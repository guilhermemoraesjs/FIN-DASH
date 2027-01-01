// Compras pela interface: cadastro, edição, meses e a regra de que só vira despesa com confirmação.
// Uso: node tests/e2e/compras.mjs     (SHOTS=pasta salva telas)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
process.env.VITE_STORE = 'local';
const server = await createServer({ server: { port: 5195 }, logLevel: 'error' });
await server.listen();
const base = 'http://localhost:5195/';
const shots = process.env.SHOTS;
const browser = await chromium.launch();
const problems = [];
const step = async (name, run) => { await run(); console.log(`✓ ${name}`); };
const QUESTION = 'Você deseja registrar esta compra como uma despesa?';

try {
  const context = await browser.newContext({ locale: 'pt-BR', viewport: { width: 1280, height: 900 } });
  context.setDefaultTimeout(6000);
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.clock.setFixedTime(new Date('2027-01-20T12:00:00-03:00'));
  await page.goto(`${base}#/compras`);
  await page.getByRole('heading', { level: 1, name: 'Compras' }).waitFor();

  const dialog = page.getByRole('dialog');
  const closed = () => dialog.waitFor({ state: 'detached' });
  const field = (label) => dialog.getByLabel(label, { exact: true });
  const button = (name) => dialog.getByRole('button', { name });
  const text = async (locator) => (await locator.first().innerText()).replace(/\s+/g, ' ');
  const panel = (title) => page.locator('.panel', { has: page.getByRole('heading', { level: 2, name: title, exact: true }) });
  const row = (name) => page.locator('.row', { hasText: name });
  const check = (name) => page.getByRole('button', { name: `Marcar ${name} como comprado`, exact: true });
  const uncheck = (name) => page.getByRole('button', { name: `Desmarcar ${name} como comprado`, exact: true });
  const db = () => page.evaluate(() => ({ entries: [], series: [], purchases: [], ...JSON.parse(localStorage.getItem('fin-dash:local') ?? '{}') }));
  const expenses = async () => { const d = await db(); return d.entries.length + d.series.length; };
  const stored = async (name) => (await db()).purchases.find((p) => p.name === name);
  const shot = async (name) => {
    if (!shots) return;
    for (const [kind, size] of [['computador', { width: 1280, height: 900 }], ['celular', { width: 390, height: 844 }]]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(450);
      await page.screenshot({ path: `${shots}/${name}-${kind}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  };
  const add = async (fill, select = {}) => {
    await page.getByRole('button', { name: 'Adicionar item' }).filter({ visible: true }).first().click();
    for (const [label, value] of Object.entries(fill)) await field(label).fill(value);
    for (const [label, value] of Object.entries(select)) await field(label).selectOption({ label: value });
    await button('Adicionar').click();
  };

  await step('cadastro com e sem valor, e nome obrigatório', async () => {
    await page.getByText('Nenhuma compra planejada em janeiro').waitFor();
    await add({});
    await dialog.getByText('Diga o que vão comprar.').waitFor();
    await field('Nome do produto').fill('Jogo de toalhas');
    await button('Adicionar').click();
    await closed();
    await add({ 'Nome do produto': 'Fone de ouvido', 'Valor estimado (opcional)': '250', 'Observações (opcional)': 'Sem fio' },
      { Categoria: 'Eletrônicos', 'Responsável (opcional)': 'Tati' });
    await closed();
    assert.deepEqual(await dialog.count(), 0);
    const { id: _i, createdAt: _c, ...phone } = await stored('Fone de ouvido');
    assert.deepEqual(phone, { name: 'Fone de ouvido', category: 'electronics', month: '2027-01', person: 'tati', amount: 25000, notes: 'Sem fio', bought: false, boughtOn: null, expenseId: null });
    const towels = await stored('Jogo de toalhas');
    assert.deepEqual([towels.amount, towels.person, towels.notes, towels.category], [null, null, '', 'home']);
    await add({ 'Nome do produto': 'Tênis', 'Valor estimado (opcional)': '300' }, { Categoria: 'Vestuário' });
    await closed();
    await add({ 'Nome do produto': 'Livro', 'Valor estimado (opcional)': '60' }, { Categoria: 'Presentes' });
    await closed();
    assert.deepEqual(await panel('Pendentes').getByRole('heading', { level: 3 }).allInnerTexts(), ['Casa', 'Vestuário', 'Eletrônicos', 'Presentes']);
    assert.match(await text(page.locator('.hero')), /4 itens Comprados 0 itens Estimativa do que falta R\$ 610,00 0 de 4 itens comprados 1 sem valor/);
    assert.equal(await expenses(), 0);
  });

  await step('edição, exclusão e desfazer', async () => {
    await row('Livro').locator('.row-main').click();
    await field('Nome do produto').fill('Livro de receitas');
    await field('Valor estimado (opcional)').fill('75,50');
    await shot('compras-editar');
    await button('Salvar').click();
    await closed();
    assert.equal((await stored('Livro de receitas')).amount, 7550);
    await row('Livro de receitas').locator('.row-main').click();
    await button('Apagar').click();
    await button('Manter').click();
    await button('Apagar').click();
    await button(/^Apagar/).click();
    await closed();
    assert.equal(await row('Livro de receitas').count(), 0);
    await page.getByRole('button', { name: 'Desfazer' }).click();
    await row('Livro de receitas').waitFor();
    assert.equal(await expenses(), 0);
  });

  await step('sem valor, marca direto, sem perguntar', async () => {
    await check('Jogo de toalhas').click();
    await uncheck('Jogo de toalhas').waitFor();
    assert.equal(await dialog.count(), 0);
    assert.match(await text(panel('Comprados')), /1 item Casa 1 item Jogo de toalhas 20 jan/);
    assert.equal(await expenses(), 0);
  });

  await step('com valor, pergunta; fechar a pergunta não muda nada', async () => {
    await check('Tênis').click();
    await dialog.getByRole('heading', { name: QUESTION }).waitFor();
    await shot('compras-pergunta');
    await page.keyboard.press('Escape');
    await closed();
    assert.equal((await stored('Tênis')).bought, false);
    assert.equal(await expenses(), 0);
  });

  await step('“Não” marca o item e não cria despesa', async () => {
    await check('Tênis').click();
    await button(/^Não, apenas marcar como comprado/).click();
    await uncheck('Tênis').waitFor();
    assert.deepEqual([(await stored('Tênis')).bought, (await stored('Tênis')).expenseId], [true, null]);
    assert.equal(await expenses(), 0);
    await page.goto(`${base}#/saidas`);
    await page.getByRole('heading', { level: 1, name: 'Saídas' }).waitFor();
    assert.equal(await page.getByText('Tênis').count(), 0);
    await page.goto(`${base}#/compras`);
  });

  await step('“Sim” abre Saídas preenchido; cancelar deixa tudo como estava', async () => {
    await check('Fone de ouvido').click();
    await button(/^Sim, registrar como despesa/).click();
    await dialog.getByRole('heading', { name: 'Nova despesa' }).waitFor();
    assert.equal(await field('Nome da despesa').inputValue(), 'Fone de ouvido');
    assert.equal(await field('Valor em reais').inputValue(), '250,00');
    await shot('compras-despesa');
    // Sem categoria, o formulário de Saídas não deixa concluir.
    await button('Adicionar').click();
    assert.equal(await expenses(), 0);
    await button('Fechar').click();
    await closed();
    assert.equal((await stored('Fone de ouvido')).bought, false);
    assert.equal(await expenses(), 0);
  });

  await step('concluir cria uma despesa só e marca o item', async () => {
    await check('Fone de ouvido').click();
    await button(/^Sim, registrar como despesa/).click();
    await field('Categoria').selectOption({ label: 'Lazer' });
    await button('Adicionar').click();
    await closed();
    await uncheck('Fone de ouvido').waitFor();
    await row('Fone de ouvido').getByText('Despesa registrada').waitFor();
    const { entries } = await db();
    assert.equal(entries.length, 1);
    assert.deepEqual([entries[0].description, entries[0].amount, entries[0].person, entries[0].date], ['Fone de ouvido', 25000, 'tati', '2027-01-20']);
    await shot('compras-lista');
  });

  await step('desmarcar e marcar de novo não pergunta nem duplica', async () => {
    await uncheck('Fone de ouvido').click();
    await check('Fone de ouvido').click();
    await uncheck('Fone de ouvido').waitFor();
    assert.equal(await dialog.count(), 0);
    assert.equal(await expenses(), 1);
    await page.goto(`${base}#/saidas`);
    await page.getByRole('heading', { level: 1, name: 'Saídas' }).waitFor();
    assert.equal(await row('Fone de ouvido').count(), 1);
    await page.goto(`${base}#/compras`);
  });

  await step('apagar o item não apaga a despesa', async () => {
    await row('Fone de ouvido').locator('.row-main').click();
    await dialog.getByText('A despesa desta compra já está em Saídas.').waitFor();
    await button('Apagar').click();
    await button(/continua em Saídas/).click();
    await closed();
    assert.equal(await expenses(), 1);
    await page.getByRole('button', { name: 'Desfazer' }).click();
    await row('Fone de ouvido').waitFor();
  });

  await step('meses: cada lista no seu, com o histórico mantido', async () => {
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await page.getByText('Nenhuma compra planejada em fevereiro').waitFor();
    await add({ 'Nome do produto': 'Ventilador' });
    await closed();
    assert.equal((await stored('Ventilador')).month, '2027-02');
    await page.getByRole('button', { name: 'Mês anterior' }).click();
    assert.equal(await row('Ventilador').count(), 0);
    assert.match(await text(page.locator('.hero')), /1 item Comprados 3 itens/);
    await row('Livro de receitas').locator('.row-main').click();
    await field('Mês').fill('2026-12');
    await button('Salvar').click();
    await closed();
    await page.getByText('Tudo comprado neste mês.').waitFor();
    await page.getByRole('button', { name: 'Mês anterior' }).click();
    await row('Livro de receitas').waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'Mês anterior' }).click();
    await row('Livro de receitas').waitFor();
  });

  await step('no celular: dentro de Mais, com o botão + para adicionar', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}#/hoje`);
    await page.locator('.tabbar').getByRole('button', { name: 'Mais' }).click();
    await dialog.getByRole('link', { name: 'Compras' }).click();
    await page.getByRole('heading', { level: 1, name: 'Compras' }).waitFor();
    await closed();
    await page.locator('.fab').click();
    await dialog.getByRole('heading', { name: 'Novo item' }).waitFor();
    await button('Fechar').click();
    await closed();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  });

  assert.deepEqual(problems, [], 'erros na página');
  console.log('\nTodos os cenários passaram.');
} finally {
  await browser.close();
  await server.close();
}
