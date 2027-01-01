// Gui e Tati ao mesmo tempo: conflitos, pagamentos, uso sem internet, saída do aparelho e acesso retirado.
// Uso: npm run test:sync           (SHOTS=pasta salva telas)
import assert from 'node:assert/strict';
import {
  addExpense, admin, closed, cut, dialog, documents, editAmount, enter, entry, everythingStored, finish, go, leave, member, newContext, openPage, pay, shot, step, uncut, until,
} from './apoio.mjs';

await finish(async () => {
  await step('e-mail fora da lista não entra', async () => {
    const { page, context } = await enter('estranho@example.com');
    await page.getByText('A conta estranho@example.com não tem acesso.').waitFor();
    await context.close();
  });

  const [gui, tati] = await Promise.all([enter('gui@example.com'), enter('tati@example.com')]);
  const pages = [gui.page, tati.page];
  await step('Gui e Tati entram, cada um com seu nome', async () => {
    await Promise.all(pages.map((page) => page.getByText('Comecem pelo que se repete').waitFor()));
    await go(tati.page, 'config');
    await tati.page.getByText('Você está usando como Tati').waitFor();
  });

  await step('lançamento de um aparece para o outro na hora', async () => {
    await addExpense(gui.page, 'Feira', '100');
    await go(tati.page, 'saidas');
    await tati.page.getByText('Feira').waitFor();
  });

  await step('valor mudado por Gui e pagamento marcado por Tati, sem internet: ficam os dois', async () => {
    await tati.context.setOffline(true);
    await tati.page.getByRole('button', { name: 'Marcar Feira como pago' }).click();
    await tati.page.getByText('1 alteração esperando').waitFor();
    await editAmount(gui.page, 'Feira', '150');
    await until(async () => (await entry('Feira')).amount === 15000, 'valor novo no servidor');
    await tati.context.setOffline(false);
    await until(async () => { const e = await entry('Feira'); return e.amount === 15000 && e.settled === true; }, 'as duas alterações');
    await Promise.all(pages.map((page) => page.getByRole('button', { name: 'Desmarcar Feira como pago' }).waitFor()));
  });

  await step('o mesmo campo mudado pelos dois vira pergunta, e a resposta vale', async () => {
    await tati.context.setOffline(true);
    await editAmount(tati.page, 'Feira', '300');
    await editAmount(gui.page, 'Feira', '200');
    await until(async () => (await entry('Feira')).amount === 20000, 'valor do Gui');
    await tati.context.setOffline(false);
    await tati.page.getByText('Uma alteração sua precisa de decisão.').waitFor({ timeout: 30000 });
    assert.equal((await entry('Feira')).amount, 20000);
    await tati.page.getByRole('button', { name: 'Resolver' }).click();
    const table = (await dialog(tati.page).locator('.compare').innerText()).replace(/\s+/g, ' ');
    assert.match(table, /Valor R\$ 300,00 R\$ 200,00/);
    await shot(tati.page, 'conflito');
    await dialog(tati.page).getByRole('button', { name: 'Usar a minha' }).click();
    await closed(tati.page);
    await until(async () => (await entry('Feira')).amount === 30000, 'escolha da Tati');
    assert.equal(await tati.page.getByText('precisa de decisão').count(), 0);
  });

  await step('painel aberto há tempo não apaga o que o outro mudou', async () => {
    await gui.page.locator('.row-main', { hasText: 'Feira' }).click();
    await editAmount(tati.page, 'Feira', '120');
    await until(async () => (await entry('Feira')).amount === 12000, 'valor da Tati');
    await dialog(gui.page).getByLabel('Nome da despesa', { exact: true }).fill('Feira livre');
    await dialog(gui.page).getByRole('button', { name: 'Salvar' }).click();
    await until(async () => (await entry('Feira livre'))?.amount === 12000, 'nome novo com o valor da Tati');
  });

  await step('dois pagamentos simultâneos da mesma fatura são somados', async () => {
    await go(gui.page, 'cartoes');
    await gui.page.locator('.page-header').getByRole('button', { name: 'Novo cartão' }).click();
    await dialog(gui.page).getByLabel('Nome do cartão').fill('Nubank');
    await dialog(gui.page).getByLabel('Limite total').fill('5000');
    // Fecha amanhã ou depois, para a compra de hoje cair na fatura aberta.
    const closing = (new Date().getDate() % 28) + 1;
    await dialog(gui.page).getByLabel('Dia do fechamento').fill(String(closing));
    await dialog(gui.page).getByLabel('Dia do vencimento').fill(String((closing % 28) + 1));
    await dialog(gui.page).getByRole('button', { name: 'Salvar' }).click();
    await closed(gui.page);
    await addExpense(gui.page, 'Geladeira', '300', true);
    await go(tati.page, 'cartoes');
    await tati.page.getByRole('button', { name: 'Pagar fatura' }).waitFor();
    await Promise.all([pay(gui.page, '100'), pay(tati.page, '50')]);
    await until(async () => (await documents('payments')).length === 2, 'dois pagamentos');
    assert.deepEqual((await documents('payments')).map((p) => p.amount).sort((a, b) => a - b), [5000, 10000]);
    await Promise.all(pages.map((page) => page.getByText('falta R$ 150,00').waitFor()));
  });

  await step('pagar a fatura inteira duas vezes avisa antes de gravar', async () => {
    await tati.context.setOffline(true);
    await pay(tati.page, '150');
    await pay(gui.page, '150');
    await until(async () => (await documents('payments')).length === 3, 'pagamento do Gui');
    await tati.context.setOffline(false);
    await tati.page.getByRole('button', { name: 'Resolver' }).click({ timeout: 30000 });
    await dialog(tati.page).getByText('Confira se não é o mesmo pagamento').waitFor();
    await shot(tati.page, 'pagamento');
    await dialog(tati.page).getByRole('button', { name: 'Descartar a minha' }).click();
    await closed(tati.page);
    assert.equal((await documents('payments')).length, 3);
  });

  await step('os dois criam a mesma fonte e definem metas ao mesmo tempo: nada duplica nem se perde', async () => {
    const own = async (page, name) => {
      await go(page, 'entradas');
      await page.locator('.page-header').getByRole('button', { name: 'Nova entrada' }).click();
      await dialog(page).getByLabel('Valor em reais').fill('70');
      await dialog(page).getByLabel('Fonte', { exact: true }).selectOption({ label: 'Outra entrada…' });
      await dialog(page).getByLabel('Nome da fonte', { exact: true }).fill(name);
      await dialog(page).getByRole('button', { name: 'Adicionar' }).click();
      await closed(page);
    };
    const goal = async (page, label) => {
      await go(page, 'planejamento/renda');
      await page.getByRole('button', { name: 'Definir metas' }).click();
      await dialog(page).getByLabel(label, { exact: true }).fill('600');
      await dialog(page).getByRole('button', { name: 'Salvar' }).click();
      await closed(page);
    };
    await Promise.all([gui, tati].map((d) => d.context.setOffline(true)));
    await Promise.all([own(gui.page, 'Venda da mesa'), own(tati.page, 'venda da mesa')]);
    await Promise.all([goal(gui.page, 'Meta do Uber'), goal(tati.page, 'Meta de plantões')]);
    await Promise.all([gui, tati].map((d) => d.context.setOffline(false)));
    await until(async () => { const [p] = await documents('plans'); return p?.uber === 60000 && p?.shifts === 60000; }, 'as duas metas');
    await until(async () => (await documents('entries')).filter((e) => e.amount === 7000).length === 2, 'as duas entradas');
    assert.equal((await documents('categories')).length, 1);
    assert.equal((await documents('plans')).length, 1);
    await Promise.all(pages.map((page) => page.getByText('Uber R$ 600,00 e plantões R$ 600,00 somam').waitFor()));
    for (const page of pages) assert.equal(await page.getByText('precisa de decisão').count(), 0);
  });

  await step('Hoje: conta criada e paga por um muda a agenda do outro, sem internet inclusive', async () => {
    await go(tati.page, 'hoje');
    await addExpense(gui.page, 'Conta de hoje', '80');
    await go(gui.page, 'hoje');
    const row = tati.page.locator('.agenda .row', { hasText: 'Conta de hoje' });
    await row.waitFor();
    const due = async (page) => (await page.locator('.agenda .verdict strong').innerText());
    assert.equal(await due(gui.page), await due(tati.page));
    await tati.context.setOffline(true);
    await tati.page.getByRole('button', { name: 'Marcar Conta de hoje como pago' }).click();
    await gui.page.getByRole('button', { name: 'Marcar Conta de hoje como pago' }).waitFor();
    await tati.context.setOffline(false);
    await gui.page.getByRole('button', { name: 'Desmarcar Conta de hoje como pago' }).waitFor({ timeout: 30000 });
    assert.equal((await documents('entries')).filter((e) => e.description === 'Conta de hoje').length, 1);
    assert.equal(await due(gui.page), await due(tati.page));
  });

  await step('Compras: o que um anota aparece para o outro, e a mesma compra registrada pelos dois vira uma despesa só', async () => {
    await Promise.all(pages.map((page) => go(page, 'compras')));
    await gui.page.locator('.page-header').getByRole('button', { name: 'Adicionar item' }).click();
    await dialog(gui.page).getByLabel('Nome do produto', { exact: true }).fill('Cafeteira');
    await dialog(gui.page).getByLabel('Valor estimado (opcional)', { exact: true }).fill('320');
    await dialog(gui.page).getByRole('button', { name: 'Adicionar' }).click();
    await closed(gui.page);
    const mark = (page) => page.getByRole('button', { name: 'Marcar Cafeteira como comprado', exact: true });
    const marked = (page) => page.getByRole('button', { name: 'Desmarcar Cafeteira como comprado', exact: true });
    await mark(tati.page).waitFor();
    const before = (await documents('entries')).length;
    // Só marcar: aparece para o outro e não mexe em Saídas.
    await mark(tati.page).click();
    await dialog(tati.page).getByRole('button', { name: /^Não, apenas marcar/ }).click();
    await marked(gui.page).waitFor();
    assert.equal((await documents('entries')).length, before);
    await marked(gui.page).click();
    await mark(tati.page).waitFor();
    // Os dois registram sem internet.
    const register = async (page) => {
      await mark(page).click();
      await dialog(page).getByRole('button', { name: /^Sim, registrar/ }).click();
      await dialog(page).getByLabel('Categoria', { exact: true }).selectOption({ label: 'Mercado' });
      await dialog(page).getByRole('button', { name: 'Adicionar' }).click();
      await closed(page);
    };
    await Promise.all([gui, tati].map((d) => d.context.setOffline(true)));
    await register(gui.page);
    await register(tati.page);
    await gui.context.setOffline(false);
    await until(async () => Boolean(await entry('Cafeteira')), 'despesa do Gui');
    await tati.context.setOffline(false);
    await tati.page.getByText('precisa de decisão').waitFor({ timeout: 30000 });
    await tati.page.getByRole('button', { name: 'Resolver' }).click();
    await dialog(tati.page).getByText('já foi registrada como despesa').waitFor();
    assert.equal(await dialog(tati.page).getByRole('button', { name: 'Gravar mesmo assim' }).count(), 0);
    await dialog(tati.page).getByRole('button', { name: 'Descartar a minha' }).click();
    await closed(tati.page);
    assert.equal((await documents('entries')).filter((e) => e.description === 'Cafeteira').length, 1);
    await Promise.all(pages.map((page) => page.locator('.row', { hasText: 'Cafeteira' }).getByText('Despesa registrada').waitFor()));
  });

  await step('nome da fonte trocado por um aparece para o outro', async () => {
    await go(gui.page, 'config');
    await gui.page.getByRole('radio', { name: 'Entradas' }).check();
    await gui.page.locator('.row-main', { hasText: /venda da mesa/i }).click();
    await dialog(gui.page).getByLabel('Nome', { exact: true }).fill('Móveis usados');
    await dialog(gui.page).getByRole('button', { name: 'Salvar' }).click();
    await closed(gui.page);
    await go(tati.page, 'entradas');
    await tati.page.getByLabel('Fonte', { exact: true }).or(tati.page.getByText('Móveis usados')).first().waitFor();
    await until(async () => (await tati.page.locator('.row', { hasText: 'Móveis usados' }).count()) === 2, 'nome novo na Tati');
  });

  await step('sem internet: fechar e reabrir mantém os dados e o que falta enviar', async () => {
    await cut(tati.context);
    await addExpense(tati.page, 'Sem sinal', '30');
    await tati.page.waitForTimeout(500);
    await tati.page.close();
    tati.page = await openPage(tati.context, 'tati@example.com');
    await go(tati.page, 'saidas');
    await tati.page.getByText('Sem sinal').waitFor({ timeout: 20000 });
    await tati.page.getByText('Feira livre').waitFor();
    assert.equal(await entry('Sem sinal'), undefined);
    await uncut(tati.context);
    await until(async () => Boolean(await entry('Sem sinal')), 'envio depois de reabrir');
    assert.equal((await documents('entries')).filter((e) => e.description === 'Sem sinal').length, 1);
  });

  await step('duas abas abertas não enviam em dobro', async () => {
    const other = await openPage(tati.context, 'tati@example.com');
    await go(other, 'saidas');
    await other.getByText('Sem sinal').waitFor();
    await tati.context.setOffline(true);
    await addExpense(tati.page, 'Da aba 1', '1');
    await addExpense(other, 'Da aba 2', '2');
    await tati.context.setOffline(false);
    await until(async () => (await entry('Da aba 1')) && (await entry('Da aba 2')), 'as duas abas');
    const names = (await documents('entries')).map((e) => e.description).filter((n) => n.startsWith('Da aba'));
    assert.deepEqual(names.sort(), ['Da aba 1', 'Da aba 2']);
    tati.other = other;
  });

  await step('sair avisa o que ainda não foi enviado', async () => {
    await tati.context.setOffline(true);
    await addExpense(tati.page, 'Não enviada', '9');
    await go(tati.page, 'config');
    await tati.page.getByRole('button', { name: 'Sair', exact: true }).click();
    await dialog(tati.page).getByText('Uma alteração ainda não foi enviada e será perdida.').waitFor();
    await shot(tati.page, 'sair');
    await dialog(tati.page).getByRole('button', { name: 'Continuar conectado' }).click();
    await tati.context.setOffline(false);
    await until(async () => Boolean(await entry('Não enviada')), 'envio da pendência');
  });

  await step('sair apaga tudo do aparelho, em todas as abas, inclusive restos do app antigo', async () => {
    assert.match(await everythingStored(tati.page), /Feira livre/);
    await tati.page.evaluate(() => { localStorage.setItem('fd_bk_txns', '[{"desc":"Gasto antigo"}]'); localStorage.setItem('fp', '{"income":1}'); });
    await tati.page.evaluate(() => new Promise((r) => { const q = indexedDB.open('firestore/[DEFAULT]/fin-dash-fc0a8/main'); q.onsuccess = () => { q.result.close(); r(); }; }));
    await leave(tati.page);
    await tati.other.getByRole('button', { name: 'Entrar com Google' }).waitFor();
    const left = await everythingStored(tati.page);
    for (const secret of ['Feira', 'Nubank', 'Sem sinal', 'Gasto antigo', 'income', 'tati@example.com']) {
      assert.ok(!left.includes(secret), `sobrou "${secret}"`);
    }
    assert.ok(!(await tati.page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).some((n) => n.startsWith('firestore/')));
    await tati.other.close();
  });

  await step('sem internet depois de sair, nada abre', async () => {
    await cut(tati.context);
    await tati.context.route(/127\.0\.0\.1:9099/, (r) => r.abort());
    const page = await openPage(tati.context, 'tati@example.com');
    await page.getByRole('button', { name: 'Entrar com Google' }).waitFor();
    assert.equal(await page.getByText('Feira').count(), 0);
    await page.close();
    await tati.context.unrouteAll();
  });

  await step('outra conta no mesmo navegador não vê nada da anterior', async () => {
    const { page } = await enter('estranho@example.com', { context: tati.context });
    await page.getByText('não tem acesso').waitFor();
    assert.ok(!(await everythingStored(page)).includes('Feira'));
    await page.getByRole('button', { name: 'Usar outra conta' }).click();
    await page.getByRole('button', { name: 'Entrar com Google' }).waitFor();
    await page.close();
  });

  await step('navegador que não deixa guardar nada: mesma base, avisa antes de fechar e envia', async () => {
    const context = await newContext();
    await context.addInitScript(() => { IDBFactory.prototype.open = () => { throw new DOMException('bloqueado', 'InvalidStateError'); }; });
    const { page } = await enter('tati@example.com', { context });
    await go(page, 'saidas');
    await page.getByText('Feira livre').waitFor();
    await context.setOffline(true);
    await addExpense(page, 'Janela privada', '40');
    await page.getByText('Não feche esta aba antes de tudo ser enviado.').waitFor();
    await context.setOffline(false);
    await until(async () => Boolean(await entry('Janela privada')), 'envio só com memória');
    await context.close();
  });

  await step('Uber e Gasolina: um registra, o outro vê e edita, também sem internet, sem duplicar', async () => {
    const [gui, tati] = await Promise.all([enter('gui@example.com'), enter('tati@example.com')]);
    await Promise.all([gui, tati].map(({ page }) => page.locator('h1').waitFor()));
    const add = async (page, path, fill) => {
      await go(page, path);
      await page.locator('.page-header').getByRole('button', { name: /^Registrar/ }).click();
      for (const [label, value] of Object.entries(fill)) await dialog(page).getByLabel(label, { exact: true }).fill(value);
      await dialog(page).getByRole('button', { name: 'Adicionar' }).click();
      await closed(page);
    };
    const mine = async (category) => (await documents('entries')).filter((e) => e.categoryId === category);
    const verdict = (page) => page.locator('.verdict strong').innerText();
    // A Tati registra: o responsável continua sendo o Gui.
    await add(tati.page, 'uber', { 'Valor bruto recebido': '180', 'Gasolina do dia (opcional)': '35' });
    await go(gui.page, 'uber');
    await gui.page.locator('.verdict').getByText('145,00').waitFor();
    assert.deepEqual((await mine('inc-uber')).map((e) => [e.amount, e.fuel, e.person]), [[18000, 3500, 'gui']]);
    // Cada um muda um campo do mesmo dia, um deles sem internet.
    const change = async (page, label, value) => {
      await page.locator('.row-main').click();
      await dialog(page).getByLabel(label, { exact: true }).fill(value);
      await dialog(page).getByRole('button', { name: 'Salvar' }).click();
      await closed(page);
    };
    await tati.context.setOffline(true);
    await change(tati.page, 'Gasolina do dia (opcional)', '40');
    assert.match(await verdict(tati.page), /140,00/);
    await change(gui.page, 'Valor bruto recebido', '200');
    await until(async () => (await mine('inc-uber'))[0].amount === 20000, 'bruto do Gui');
    await tati.context.setOffline(false);
    await until(async () => (await mine('inc-uber'))[0].fuel === 4000, 'gasolina da Tati');
    await Promise.all([gui, tati].map(({ page }) => page.locator('.verdict').getByText('160,00').waitFor()));
    // O primeiro abastecimento dos dois sai sem internet: uma categoria só, dois registros.
    await Promise.all([gui, tati].map(({ context }) => context.setOffline(true)));
    await add(gui.page, 'gasolina', { 'Valor total pago': '100', 'Litros (opcional)': '16,5' });
    await add(tati.page, 'gasolina', { 'Valor total pago': '60' });
    await Promise.all([gui, tati].map(({ context }) => context.setOffline(false)));
    await until(async () => (await mine('exp-gasolina')).length === 2, 'os dois abastecimentos');
    await Promise.all([gui, tati].map(({ page }) => page.locator('.verdict').getByText('160,00').waitFor()));
    assert.equal((await documents('categories')).filter((c) => c.id === 'exp-gasolina').length, 1);
    assert.deepEqual((await mine('exp-gasolina')).map((e) => [e.amount, e.liters, e.person]).sort((a, b) => b[0] - a[0]), [[10000, 16500, 'gui'], [6000, undefined, 'gui']]);
    assert.equal(await tati.page.getByText('precisa de decisão').count(), 0);
    // Um apaga, some para o outro.
    await gui.page.locator('.row-main', { hasText: 'Sem litros' }).click();
    await dialog(gui.page).getByRole('button', { name: 'Apagar' }).click();
    await dialog(gui.page).getByRole('button', { name: /^Apagar/ }).click();
    await tati.page.locator('.verdict').getByText('100,00').waitFor();
    await shot(tati.page, 'gasolina-tati');
    await Promise.all([gui, tati].map(({ context }) => context.close()));
  });

  await step('acesso retirado fecha o app na hora e limpa o aparelho', async () => {
    const { page, context } = await enter('tati@example.com');
    await go(page, 'saidas');
    await page.getByText('Feira livre').waitFor();
    await page.waitForTimeout(500);
    await admin('members/tati@example.com', { method: 'DELETE' });
    await page.getByText('A conta tati@example.com não tem acesso.').waitFor();
    assert.ok(!(await everythingStored(page)).includes('Feira'));
    await context.close();
    await member('tati');
  });

  await step('acesso retirado com o aparelho sem internet: limpa ao reconectar, e o registro pendente não entra', async () => {
    const { page, context } = await enter('tati@example.com');
    await go(page, 'saidas');
    await page.getByText('Feira livre').waitFor();
    await context.setOffline(true);
    await addExpense(page, 'Depois de sair', '1');
    await admin('members/tati@example.com', { method: 'DELETE' });
    await context.setOffline(false);
    await page.getByText('A conta tati@example.com não tem acesso.').waitFor({ timeout: 40000 });
    assert.ok(!(await everythingStored(page)).includes('Feira'));
    assert.equal(await entry('Depois de sair'), undefined);
    await context.close();
    await member('tati');
  });
});
