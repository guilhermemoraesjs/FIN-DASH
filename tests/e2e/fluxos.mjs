// Percorre os fluxos financeiros principais pela interface, com data fixa e dados locais.
// Uso: npm run test:e2e            (SHOTS=pasta salva telas)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
process.env.VITE_STORE = 'local';
const server = await createServer({ server: { port: 5199 }, logLevel: 'error' });
await server.listen();
const base = 'http://localhost:5199/';
const shots = process.env.SHOTS;
const browser = await chromium.launch();
const problems = [];

async function open(options) {
  const context = await browser.newContext({ locale: 'pt-BR', ...options });
  context.setDefaultTimeout(6000);
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.clock.setFixedTime(new Date('2026-07-10T12:00:00'));
  await page.goto(base);
  return { context, page };
}

const step = async (name, run) => {
  await run();
  console.log(`✓ ${name}`);
};

try {
  const { context, page } = await open({ viewport: { width: 1280, height: 900 } });
  const go = (path) => page.goto(`${base}#/${path}`);
  const dialog = page.getByRole('dialog');
  const text = async (selector) => (await page.locator(selector).first().innerText()).replace(/\s+/g, ' ');
  const field = (label) => dialog.getByLabel(label, { exact: true });
  const choose = (group, option) =>
    dialog.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name: option, exact: true }).check();
  const closed = () => dialog.waitFor({ state: 'detached' });

  async function expense(data) {
    await go('saidas');
    await page.locator('.sidebar .add').click();
    await dialog.getByRole('button', { name: /^Despesa/ }).click();
    await field('Valor em reais').fill(data.amount);
    await field('Nome da despesa').fill(data.name);
    await field('Categoria').selectOption({ label: data.category });
    if (data.person) await choose('Responsável', data.person);
    if (data.card) {
      await field('Forma de pagamento').selectOption('credit');
      await field('Cartão').selectOption({ label: data.card });
    }
    await dialog.locator('input[type=date]').first().fill(data.date);
    if (data.repeat) await choose('Repetição', data.repeat);
    if (data.installments) await dialog.getByLabel('Número de parcelas').fill(String(data.installments));
    if (data.firstInstallment) await dialog.getByLabel('Começar da parcela').fill(String(data.firstInstallment));
    if (data.each) await choose('O valor informado é', 'De cada parcela');
    if (data.tag) {
      await dialog.getByText('Etiqueta e observações').click();
      await dialog.locator('input[list=tags]').fill(data.tag);
    }
    await dialog.getByRole('button', { name: 'Adicionar' }).click();
    await closed();
  }
  async function income(data) {
    await go('entradas');
    await page.locator('.page-header').getByRole('button', { name: 'Nova entrada' }).click();
    await field('Valor em reais').fill(data.amount);
    await field('Descrição').fill(data.name);
    await field('Fonte').selectOption({ label: data.source });
    // Ganho do Uber é sempre do Gui: não há escolha.
    if (data.source === 'Uber') assert.equal(await dialog.getByRole('radiogroup', { name: 'Responsável' }).count(), 0);
    else await choose('Responsável', data.person);
    await field(data.source === 'Uber' ? 'Dia trabalhado' : 'Data prevista').fill(data.date);
    if (data.recurring) await choose('Repetição', 'Recorrente');
    if (data.received) await dialog.getByRole('switch').check();
    await dialog.getByRole('button', { name: 'Adicionar' }).click();
    await closed();
  }

  await step('começa vazio e orienta os primeiros passos', async () => {
    await page.getByText('Comecem pelo que se repete').waitFor();
    if (shots) await page.screenshot({ path: `${shots}/vazio.png` });
  });

  await step('formulário recusa lançamento incompleto', async () => {
    await go('saidas');
    await page.locator('.page-header').getByRole('button', { name: 'Nova despesa' }).click();
    await dialog.getByRole('button', { name: 'Adicionar' }).click();
    assert.equal(await dialog.getByRole('alert').count(), 3);
    await dialog.getByRole('button', { name: 'Fechar' }).click();
    await closed();
  });

  await step('cadastra entradas recorrentes e avulsas', async () => {
    await income({ amount: '6.500,00', name: 'Salário', source: 'Salário do Gui', person: 'Gui', date: '2026-07-05', recurring: true, received: true });
    await income({ amount: '5200', name: 'Salário', source: 'Salário da Tati', person: 'Tati', date: '2026-07-30', recurring: true });
    await income({ amount: '480,50', name: 'Corridas da semana', source: 'Uber', person: 'Gui', date: '2026-07-18' });
    assert.match(await text('.summary'), /A receber em \S+ R\$ 5\.680,50 Previsto no mês R\$ 12\.180,50 Recebido R\$ 6\.500,00/);
  });

  await step('cadastra cartão e conta', async () => {
    for (const c of [['Nubank', '8000', '15', '22', 'Gui', 'Roxo'], ['Itaú', '6000', '28', '5', 'Tati', 'Laranja']]) {
      await go('cartoes');
      await page.locator('.page-header').getByRole('button', { name: 'Novo cartão' }).click();
      await field('Nome do cartão').fill(c[0]);
      await field('Limite total').fill(c[1]);
      await field('Dia do fechamento').fill(c[2]);
      await field('Dia do vencimento').fill(c[3]);
      await choose('Responsável', c[4]);
      await dialog.getByRole('radio', { name: c[5] }).click();
      await dialog.getByRole('button', { name: 'Salvar' }).click();
      await closed();
    }
    await go('cartoes/contas');
    await page.locator('.page-header').getByRole('button', { name: 'Nova conta' }).click();
    await field('Nome da conta').fill('Conta conjunta');
    await dialog.getByRole('button', { name: 'Salvar' }).click();
    await closed();
  });

  await step('compra de R$ 900 em 3x vira três parcelas de R$ 300', async () => {
    await expense({ amount: '900', name: 'Aspirador', category: 'Moradia', card: 'Nubank', date: '2026-07-10', repeat: 'Parcelada', installments: 3 });
    await go('saidas');
    assert.match(await text('.summary'), /Previsto no mês R\$ 300,00/);
    for (const expected of ['300,00', '300,00', '300,00']) {
      assert.match(await text('.summary'), new RegExp(`R\\$ ${expected}`));
      await page.getByRole('button', { name: 'Próximo mês' }).click();
    }
    await page.getByText('Nenhuma despesa em outubro').waitFor();
    await page.locator('.month-name').click();
    await go('saidas/parcelas');
    assert.match(await text('.plans'), /3 de 3 pendentes/);
  });

  await step('cadastra contas fixas, financiamento em andamento e compras', async () => {
    await expense({ amount: '2300', name: 'Aluguel', category: 'Moradia', date: '2026-07-08', repeat: 'Recorrente' });
    await expense({ amount: '1180', name: 'Financiamento do carro', category: 'Financiamentos', person: 'Tati', date: '2026-07-20', repeat: 'Parcelada', each: true, installments: 48, firstInstallment: 11 });
    await expense({ amount: '59,90', name: 'Streaming', category: 'Assinaturas', card: 'Nubank', date: '2026-07-03', repeat: 'Recorrente' });
    await expense({ amount: '742,35', name: 'Mercado do mês', category: 'Mercado', person: 'Tati', card: 'Itaú', date: '2026-06-20' });
    await expense({ amount: '2400', name: 'Passagens', category: 'Viagens', person: 'Tati', card: 'Itaú', date: '2026-07-02', repeat: 'Parcelada', installments: 6, tag: 'Férias 2027' });
    await expense({ amount: '350', name: 'Jantar de aniversário', category: 'Restaurantes e delivery', date: '2026-07-25' });
  });

  await step('mês fecha com os números certos', async () => {
    await go('inicio');
    // 2300 + 1180 + 350 + Nubank (300 + 59,90) + Itaú julho (742,35)
    assert.match(await text('.flow'), /12\.180,50.*4\.932,25/);
    assert.match(await text('.verdict'), /7\.248,25.*Mês positivo/);
  });

  await step('pagar a conta e desfazer', async () => {
    await page.getByRole('button', { name: 'Marcar Aluguel como pago' }).click();
    assert.match(await text('.flow-line.out'), /2\.300,00 pagos/);
    await page.getByRole('button', { name: 'Desfazer' }).click();
    assert.match(await text('.flow-line.out'), /0,00 pagos/);
    await page.getByRole('button', { name: 'Marcar Aluguel como pago' }).click();
  });

  await step('pagar a fatura não soma a despesa de novo', async () => {
    await page.getByRole('button', { name: 'Pagar fatura Itaú' }).click();
    await dialog.getByRole('button', { name: 'Registrar pagamento' }).click();
    await closed();
    assert.match(await text('.flow-line.out'), /4\.932,25.*3\.042,35 pagos.*1\.889,90 a pagar/);
    await go('cartoes');
    await page.locator('.credit-card', { hasText: 'Itaú' }).click();
    // Restam as 6 parcelas de 400; a fatura de julho já foi quitada.
    assert.match(await text('.facts'), /2\.400,00.*3\.600,00/);
    if (shots) await page.screenshot({ path: `${shots}/cartoes.png`, fullPage: true });
  });

  await step('reajuste vale dali em diante e o mês pago não muda', async () => {
    await go('saidas');
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await page.locator('.row-main', { hasText: 'Aluguel' }).click();
    await field('Valor em reais').fill('2500');
    await choose('Aplicar alteração a', 'Este e os próximos');
    await dialog.getByRole('button', { name: 'Salvar' }).click();
    await closed();
    assert.match(await text('.row-main:has-text("Aluguel")'), /2\.500,00/);
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    assert.match(await text('.row-main:has-text("Aluguel")'), /2\.500,00/);
    await page.locator('.month-name').click();
    assert.match(await text('.row-main:has-text("Aluguel")'), /2\.300,00/);
  });

  await step('excedente vai para a meta e não passa do disponível', async () => {
    await go('metas');
    await page.locator('.page-header').getByRole('button', { name: 'Nova meta' }).click();
    await field('Nome da meta').fill('Reserva de emergência');
    await field('Valor desejado').fill('30000');
    await field('Já guardado').fill('4500');
    await dialog.getByRole('button', { name: 'Salvar' }).click();
    await closed();
    await go('planejamento');
    await page.getByLabel('Valor a direcionar').fill('9000');
    await page.getByRole('button', { name: 'Guardar' }).click();
    await page.locator('.toast.error').waitFor();
    await page.getByLabel('Valor a direcionar').fill('3000');
    await page.getByRole('button', { name: 'Guardar' }).click();
    await page.getByText('já direcionados').waitFor();
    if (shots) await page.screenshot({ path: `${shots}/planejamento.png`, fullPage: true });
    await go('metas');
    assert.match(await text('.goal'), /25%.*7\.500,00 de R\$ 30\.000,00/);
  });

  await step('mês sem cobertura mostra quanto falta', async () => {
    await expense({ amount: '15000', name: 'Reforma', category: 'Moradia', date: '2026-09-10' });
    await go('planejamento/futuro');
    await page.getByText('Um mês fica').waitFor();
    assert.match(await text('.lead'), /setembro 2026/);
    if (shots) await page.screenshot({ path: `${shots}/futuro.png`, fullPage: true });
  });

  await step('dados sobrevivem ao recarregar', async () => {
    await page.reload();
    await go('saidas');
    assert.match(await text('.summary'), /4\.932,25/);
  });

  await step('apagar compra parcelada inteira', async () => {
    await go('saidas/parcelas');
    await page.locator('.plans button', { hasText: 'Aspirador' }).click();
    await dialog.getByRole('button', { name: 'Apagar' }).click();
    await dialog.getByRole('button', { name: /A compra inteira/ }).click();
    await closed();
    assert.equal(await page.locator('.plans li').count(), 2);
    await page.getByRole('button', { name: 'Desfazer' }).click();
    await page.locator('.plans button', { hasText: 'Aspirador' }).waitFor();
  });

  await step('arquivar cartão, conta, categoria e meta tira das opções e mantém o histórico', async () => {
    const archive = async (path, open, name) => {
      await go(path);
      await open();
      assert.equal(await dialog.getByRole('button', { name: 'Apagar', exact: true }).count(), 0);
      await dialog.getByRole('button', { name: 'Arquivar' }).click();
      if (path === 'metas') {
        // Volta ao painel da meta, que só aceita retirada.
        await dialog.getByText('Meta arquivada.').waitFor();
        assert.equal(await dialog.getByRole('button', { name: 'Guardar' }).count(), 0);
        if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/meta-arquivada.png` }); }
        await page.keyboard.press('Escape');
      }
      await closed();
      await page.getByText(/Arquivad[ao]/).first().waitFor();
      if (shots) await page.screenshot({ path: `${shots}/arquivar-${name}.png`, fullPage: true });
    };
    await go('saidas');
    const totals = await text('.summary');
    await go('cartoes');
    const card = await page.locator('.credit-card strong').first().innerText();
    const cardPage = (await page.locator('.credit-card').first().getAttribute('href')).slice(2);
    await go(cardPage);
    const invoice = await text('.invoice-head');
    await archive(cardPage, () => page.getByRole('button', { name: 'Editar cartão' }).click(), 'cartao');
    assert.equal(await text('.invoice-head'), invoice);
    await archive('cartoes/contas', () => page.locator('.row-main').first().click(), 'conta');
    const account = await page.locator('.row.settled strong').first().innerText();
    await archive('config', () => page.locator('.row-main', { hasText: 'Mercado' }).click(), 'categoria');
    await archive('metas', async () => { await page.locator('.goal button').first().click(); await dialog.getByRole('button', { name: 'Editar meta' }).click(); }, 'meta');

    await go('saidas');
    assert.equal(await text('.summary'), totals);
    await page.locator('.page-header').getByRole('button', { name: 'Nova despesa' }).click();
    const options = async (label) => dialog.getByLabel(label, { exact: true }).locator('option').allInnerTexts();
    assert.ok(!(await options('Categoria')).some((o) => o.includes('Mercado')));
    assert.equal(await dialog.locator('option', { hasText: account }).count(), 0);
    await dialog.getByLabel('Forma de pagamento').selectOption('credit');
    const left = await options('Cartão');
    assert.ok(left.length > 1 && !left.some((o) => o.includes(card)), left.join());
    await page.keyboard.press('Escape');
    await closed();
    await go('planejamento');
    assert.equal(await page.getByRole('button', { name: 'Guardar', exact: true }).count(), 0);

    // Desarquivar devolve tudo como era.
    await go('config');
    await page.locator('.row-main', { hasText: 'Mercado' }).click();
    await dialog.getByRole('button', { name: 'Desarquivar' }).click();
    await closed();
    await go(cardPage);
    await page.getByRole('button', { name: 'Editar cartão' }).click();
    await dialog.getByRole('button', { name: 'Desarquivar' }).click();
    await closed();
    await go('cartoes/contas');
    await page.locator('.row.settled .row-main').first().click();
    if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/desarquivar.png` }); }
    await dialog.getByRole('button', { name: 'Desarquivar' }).click();
    await closed();
  });

  const state = await context.storageState();
  await context.close();

  await step('todas as telas cabem no celular, no tablet e no computador', async () => {
    const pages = ['hoje', 'inicio', 'entradas', 'saidas', 'saidas/parcelas', 'planejamento', 'planejamento/renda', 'planejamento/futuro',
      'planejamento/calendario', 'uber', 'gasolina', 'cartoes', 'cartoes/contas', 'relatorios', 'metas', 'config'];
    const sizes = [['celular', 375, 812, 'light'], ['tablet', 834, 1112, 'light'], ['computador', 1440, 900, 'light'], ['escuro', 375, 812, 'dark']];
    await Promise.all(sizes.map(async ([name, width, height, colorScheme]) => {
      const view = await open({ viewport: { width, height }, colorScheme, storageState: state });
      for (const path of pages) {
        await view.page.goto(`${base}#/${path}`);
        await view.page.locator('h1').waitFor();
        const overflow = await view.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(overflow <= 0, `${path} passa ${overflow}px em ${name}`);
        if (shots) {
          await view.page.waitForTimeout(350);
          await view.page.screenshot({ path: `${shots}/${name}-${path.replace('/', '-')}.png`, fullPage: true });
        }
      }
      await view.context.close();
    }));
  });

  assert.deepEqual(problems, [], 'erros no console');
  console.log('\nTodos os fluxos passaram.');
} finally {
  await browser.close();
  await server.close();
}
