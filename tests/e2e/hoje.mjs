// Aba Hoje pela interface: fuso de Brasília, virada do mês, faturas, parcelas, alertas e celular.
// Uso: node tests/e2e/hoje.mjs     (SHOTS=pasta salva telas)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
process.env.VITE_STORE = 'local';
const server = await createServer({ server: { port: 5197 }, logLevel: 'error' });
await server.listen();
const base = 'http://localhost:5197/';
const KEY = 'fin-dash:local';
const shots = process.env.SHOTS;
const browser = await chromium.launch();
const problems = [];
const step = async (name, run) => { await run(); console.log(`✓ ${name}`); };
const { Sim, expense, income } = await server.ssrLoadModule('/tests/helpers.ts');
const { createEntry } = await server.ssrLoadModule('/src/domain/commands.ts');

const paid = (date) => ({ date, settled: true, settledOn: date });
const cardBuy = { method: 'credit', cardId: 'nu', date: '2027-01-10' };
/** 15 de janeiro de 2027: 8.900 de entradas, 8.700 de saídas, 300 atrasados de dezembro. */
function example() {
  const sim = new Sim('2027-01-15');
  sim.db.cards = [{ ...sim.db.cards[0], closingDay: 11, dueDay: 16 }];
  const add = (d) => sim.run((l) => createEntry(d, l));
  add(income({ description: 'Salário do Gui', amount: 560000, ...paid('2027-01-05') }));
  add(income({ description: 'Salário da Tati', amount: 300000, categoryId: 'inc-salario-tati', person: 'tati', date: '2027-01-20' }));
  add(income({ description: 'Plantão', amount: 30000, categoryId: 'inc-plantao', person: 'tati', date: '2027-01-17' }));
  add(expense({ description: 'Condomínio', amount: 30000, categoryId: 'exp-moradia', date: '2026-12-30', method: 'boleto' }));
  add(expense({ description: 'Aluguel', amount: 485000, categoryId: 'exp-moradia', ...paid('2027-01-05') }));
  add(expense({ description: 'Curso de inglês', amount: 28000, categoryId: 'exp-educacao', person: 'tati', method: 'boleto', date: '2027-01-12', repeat: 'installments', installments: 10, firstInstallment: 3, amountMode: 'each' }));
  add(expense({ description: 'Internet', amount: 12000, categoryId: 'exp-contas', date: '2027-01-14' }));
  add(expense({ description: 'Energia', amount: 24500, categoryId: 'exp-contas', method: 'debit', date: '2027-01-15' }));
  add(expense({ description: 'Academia', amount: 11000, categoryId: 'exp-saude', person: 'tati', ...paid('2027-01-15') }));
  add(expense({ description: 'Mercado', amount: 100000, ...cardBuy }));
  add(expense({ description: 'Jantar', amount: 48000, ...cardBuy, person: 'tati', categoryId: 'exp-alimentacao' }));
  add(expense({ description: 'Seguro do carro', amount: 19000, categoryId: 'exp-transporte', method: 'boleto', date: '2027-01-16' }));
  for (const [description, amount] of [['Financiamento do carro', 80000], ['Plano de saúde', 32500], ['Streaming', 30000]]) add(expense({ description, amount, date: '2027-01-20' }));
  return sim;
}
async function open(db, now, options = {}) {
  const context = await browser.newContext({ locale: 'pt-BR', viewport: { width: 1280, height: 900 }, ...options });
  context.setDefaultTimeout(6000);
  if (db) await context.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, [KEY, JSON.stringify(db)]);
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.clock.setFixedTime(new Date(now));
  await page.goto(base);
  await page.locator('h1').waitFor();
  return { context, page };
}
const text = async (locator) => (await locator.first().innerText()).replace(/\s+/g, ' ');
const panel = (page, title) => page.locator('.panel', { has: page.getByRole('heading', { name: title, exact: true }) });
const group = (page, title) => page.locator('.agenda .group', { has: page.getByRole('heading', { name: title, exact: true }) });
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/hoje-${name}.png`, fullPage: true }); } };
const NOON = '2027-01-15T12:00:00-03:00';

try {
  await step('sem nada cadastrado, a primeira aba é Hoje e orienta os primeiros passos', async () => {
    const { context, page } = await open(null, NOON);
    assert.equal(await text(page.locator('h1')), 'Hoje');
    await page.getByText('Comecem pelo que se repete').waitFor();
    await context.close();
  });

  const { context, page } = await open(example().db, NOON);
  await step('agenda: atrasadas, hoje e amanhã, com os detalhes e sem repetir a compra do cartão', async () => {
    await shot(page, 'computador');
    assert.equal(await text(page.locator('.page-header')), 'Hoje Sexta-feira, 15 de janeiro');
    assert.match(await text(page.locator('.agenda .verdict')), /945,00 3 atrasadas, 1 vence hoje/);
    const late = await text(group(page, 'Atrasadas'));
    assert.match(late, /700,00 Condomínio Há 16 dias Gui Moradia, Boleto R\$ 300,00 Curso de inglês Há 3 dias Tati .*3 de 10.* R\$ 280,00 Internet Venceu ontem/);
    assert.match(late, /300,00 são de meses anteriores/);
    assert.match(await text(group(page, 'Hoje')), /245,00 Energia.*Academia/);
    assert.match(await text(group(page, 'Amanhã')), /1\.670,00 .*Fatura Nubank Gui Cartão de crédito, 2 compras R\$ 1\.480,00/);
    assert.equal(await page.getByText('Mercado', { exact: true }).count(), 0);
  });

  await step('o mês: recebido, compromissos restantes e disponível fecham a conta', async () => {
    const month = await text(panel(page, 'Janeiro'));
    assert.match(month, /8\.900,00.*8\.700,00/);
    assert.match(month, /Dinheiro recebido R\$ 5\.600,00 Já pago -R\$ 4\.960,00 Compromissos restantes -R\$ 3\.740,00 Disponível após compromissos -R\$ 3\.100,00/);
    assert.match(month, /ainda precisam entrar R\$ 3\.100,00\. Há R\$ 3\.300,00 previstos/);
    assert.match(month, /Saldo realizado até hoje R\$ 640,00 Saldo previsto no fim do mês R\$ 200,00/);
    assert.match(month, /Não é o saldo do banco/);
    assert.match(await text(panel(page, 'Próximas entradas')), /3\.300,00 Plantão.*300,00 Salário da Tati.*3\.000,00/);
    assert.match(await text(panel(page, 'Gui e Tati')), /Ainda a pagar R\$ 2\.980,00 R\$ 760,00/);
  });

  await step('pagar parte da fatura e depois o resto muda só o que falta', async () => {
    const dialog = page.getByRole('dialog');
    const pay = async (value) => {
      await page.getByRole('button', { name: 'Pagar fatura Nubank' }).click();
      if (value) await dialog.getByLabel('Valor pago').fill(value);
      await dialog.getByRole('button', { name: 'Registrar pagamento' }).click();
      await dialog.waitFor({ state: 'detached' });
    };
    await pay('480');
    assert.match(await text(group(page, 'Amanhã')), /1\.190,00 .*pago R\$ 480,00/);
    assert.match(await text(panel(page, 'Janeiro')), /Já pago -R\$ 5\.440,00 Compromissos restantes -R\$ 3\.260,00 Disponível após compromissos -R\$ 3\.100,00/);
    await pay();
    assert.match(await text(group(page, 'Amanhã')), /190,00/);
    await page.getByRole('button', { name: 'Fatura Nubank paga' }).waitFor();
    assert.match(await text(panel(page, 'Janeiro')), /8\.700,00/);
  });

  await step('pagar, desfazer e abrir o lançamento original', async () => {
    await page.getByRole('button', { name: 'Marcar Internet como pago' }).click();
    assert.match(await text(page.locator('.agenda .verdict')), /825,00 2 atrasadas/);
    await page.getByRole('button', { name: 'Desfazer' }).click();
    assert.match(await text(page.locator('.agenda .verdict')), /945,00/);
    await page.locator('.agenda .row-main', { hasText: 'Energia' }).click();
    assert.equal(await page.getByRole('dialog').getByLabel('Nome da despesa', { exact: true }).inputValue(), 'Energia');
    await page.getByRole('button', { name: 'Fechar' }).click();
  });

  await step('outro mês nas demais telas não muda Hoje, e os links voltam ao mês atual', async () => {
    await page.goto(`${base}#/saidas`);
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    assert.match(await text(page.locator('.month-name')), /Fevereiro/);
    await page.goto(`${base}#/hoje`);
    assert.match(await text(panel(page, 'Janeiro')), /8\.700,00/);
    // Lançamento novo aberto daqui é de hoje, não do mês que estava em consulta.
    await page.locator('.sidebar .add').click();
    await page.getByRole('dialog').getByRole('button', { name: /^Despesa/ }).click();
    assert.equal(await page.getByRole('dialog').locator('input[type=date]').first().inputValue(), '2027-01-15');
    await page.getByRole('button', { name: 'Fechar' }).click();
    await page.getByRole('link', { name: 'Ver o mês' }).click();
    assert.match(await text(page.locator('.month-name')), /Janeiro/);
    await page.goto(`${base}#/hoje`);
    await page.getByRole('link', { name: 'Ver dia: 3 contas vencem no dia 20' }).click();
    assert.match(await text(page.locator('.day.on')), /^20/);
    // O endereço basta: abrir em outra aba leva ao mesmo dia, mesmo no mês seguinte.
    await page.goto(`${base}#/planejamento/calendario/2027-02-12`);
    await page.reload();
    assert.match(await text(page.locator('.month-name')), /Fevereiro/);
    assert.match(await text(page.locator('.day.on')), /^12/);
  });

  await step('girar o aparelho ou virar o mês não fecha o que está sendo digitado', async () => {
    const view = await open(example().db, NOON, { viewport: { width: 834, height: 1112 } });
    const dialog = view.page.getByRole('dialog');
    await view.page.getByRole('button', { name: 'Pagar fatura Nubank' }).click();
    await dialog.getByLabel('Valor pago').fill('123');
    await view.page.setViewportSize({ width: 1112, height: 834 });
    await view.page.clock.setFixedTime(new Date('2027-02-01T00:01:00-03:00'));
    const wake = () => view.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await wake();
    assert.equal(await dialog.getByLabel('Valor pago').inputValue(), '123');
    await view.page.getByRole('button', { name: 'Fechar' }).click();
    await wake();
    await view.page.getByText('Segunda-feira, 1 de fevereiro').waitFor();
    await view.context.close();
  });
  await context.close();

  await step('aparelho em Tóquio ou Los Angeles: vale o dia de Brasília', async () => {
    for (const timezoneId of ['Asia/Tokyo', 'America/Los_Angeles']) {
      const view = await open(example().db, '2027-01-31T23:30:00-03:00', { timezoneId });
      assert.match(await text(view.page.locator('.page-header')), /31 de janeiro/);
      await view.page.clock.setFixedTime(new Date('2027-02-01T00:01:00-03:00'));
      await view.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await view.page.getByText('Segunda-feira, 1 de fevereiro').waitFor();
      await panel(view.page, 'Fevereiro').waitFor();
      // As outras telas acompanham a virada.
      await view.page.goto(`${base}#/saidas`);
      assert.match(await text(view.page.locator('.month-name')), /Fevereiro/);
      await view.context.close();
    }
  });

  await step('na virada, quem consultava outro mês continua nele', async () => {
    const view = await open(example().db, '2027-01-31T23:30:00-03:00');
    await view.page.goto(`${base}#/saidas`);
    await view.page.getByRole('button', { name: 'Mês anterior' }).click();
    await view.page.clock.setFixedTime(new Date('2027-02-01T00:01:00-03:00'));
    await view.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await view.page.waitForTimeout(200);
    assert.match(await text(view.page.locator('.month-name')), /Dezembro/);
    await view.context.close();
  });

  await step('celular: Hoje na barra, Visão geral em Mais, seções recolhidas e nada cortado', async () => {
    for (const [name, colorScheme, width] of [['celular', 'light', 375], ['escuro', 'dark', 375], ['estreito', 'light', 320]]) {
      const view = await open(example().db, NOON, { viewport: { width, height: 812 }, colorScheme });
      assert.equal(await text(view.page.locator('.tabbar')), 'Hoje Entradas Saídas Plano Mais');
      assert.equal(await panel(view.page, 'Gui e Tati').getByRole('table').isVisible(), false);
      await shot(view.page, name);
      await view.page.getByText('Essenciais e outras').click();
      await view.page.getByText('Gui e Tati', { exact: true }).click();
      assert.equal(await panel(view.page, 'Gui e Tati').getByRole('table').isVisible(), true);
      await shot(view.page, `${name}-aberto`);
      assert.ok(await view.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `passa da largura em ${width}`);
      await view.page.locator('.tabbar').getByRole('button', { name: /Mais/ }).click();
      await view.page.getByRole('dialog').getByRole('link', { name: 'Visão geral' }).click();
      assert.equal(await text(view.page.locator('h1')), 'Visão geral');
      await view.context.close();
    }
  });

  await step('dia sem contas: em dia, sem seções vazias', async () => {
    const sim = new Sim('2027-01-02');
    sim.run((l) => createEntry(expense({ description: 'Seguro', amount: 19000, date: '2027-01-16' }), l));
    const view = await open(sim.db, NOON, { viewport: { width: 375, height: 812 } });
    assert.match(await text(view.page.locator('.agenda .verdict')), /Em dia Nada para pagar hoje/);
    assert.deepEqual(await view.page.locator('.agenda h2').allInnerTexts(), ['Amanhã']);
    await shot(view.page, 'em-dia');
    await view.context.close();
  });

  assert.deepEqual(problems, [], 'erros no console');
  console.log('\nTodos os cenários passaram.');
} finally {
  await browser.close();
  await server.close();
}
