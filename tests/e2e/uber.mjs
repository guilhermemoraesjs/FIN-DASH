// Uber e Gasolina pela interface: cálculos, edição, exclusão, meses, cartão e a prova de que nada conta duas vezes.
// Uso: node tests/e2e/uber.mjs     (SHOTS=pasta salva telas)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
process.env.VITE_STORE = 'local';
const server = await createServer({ server: { port: 5196 }, logLevel: 'error' });
await server.listen();
const base = 'http://localhost:5196/';
const shots = process.env.SHOTS;
const browser = await chromium.launch();
const problems = [];
const step = async (name, run) => { await run(); console.log(`✓ ${name}`); };
const card = { id: 'nu', name: 'Nubank', institution: '', limit: 500000, closingDay: 15, dueDay: 22, person: 'gui', active: true, color: 'purple' };
const { emptyDatabase } = await server.ssrLoadModule('/src/domain/types.ts');

try {
  const context = await browser.newContext({ locale: 'pt-BR', viewport: { width: 1280, height: 900 } });
  context.setDefaultTimeout(6000);
  await context.addInitScript(([db]) => { if (!localStorage.getItem('fin-dash:local')) localStorage.setItem('fin-dash:local', db); }, [JSON.stringify({ ...emptyDatabase(), cards: [card] })]);
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.clock.setFixedTime(new Date('2027-01-20T12:00:00-03:00'));
  await page.goto(base);
  await page.locator('h1').waitFor();

  const dialog = page.getByRole('dialog');
  const go = async (path, title) => { await page.goto(`${base}#/${path}`); await page.getByRole('heading', { level: 1, name: title }).waitFor(); };
  const field = (label) => dialog.getByLabel(label, { exact: true });
  const text = async (locator) => (await locator.first().innerText()).replace(/\s+/g, ' ');
  const panel = (title) => page.locator('.panel', { has: page.getByRole('heading', { name: title, exact: true }) });
  const closed = () => dialog.waitFor({ state: 'detached' });
  const submit = async (name = 'Adicionar') => { await dialog.getByRole('button', { name, exact: true }).click(); await closed(); };
  const shot = async (name) => {
    if (!shots) return;
    for (const [kind, size, scheme] of [['computador', { width: 1280, height: 900 }, 'light'], ['celular', { width: 375, height: 760 }, 'light'], ['celular-escuro', { width: 375, height: 760 }, 'dark']]) {
      await page.setViewportSize(size);
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(450);
      await page.screenshot({ path: `${shots}/${name}-${kind}.png`, fullPage: !(await dialog.count()) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme: null });
  };
  const register = async (fill) => {
    await page.locator('.page-header').getByRole('button', { name: /^Registrar/ }).click();
    for (const [label, value] of Object.entries(fill)) await field(label).fill(value);
  };
  const day = async (date, gross, fuel) => {
    await register({ 'Dia trabalhado': date, 'Valor bruto recebido': gross, ...(fuel ? { 'Gasolina do dia (opcional)': fuel } : {}) });
    await submit();
  };
  const fill = async (date, amount, liters) => {
    await register({ Data: date, 'Valor total pago': amount, ...(liters ? { 'Litros (opcional)': liters } : {}) });
    await submit();
  };
  const totals = async (path, title) => { await go(path, title); return text(page.locator('.summary')); };

  await step('três dias de Uber: total, gasolina, líquido, dias e médias', async () => {
    await go('uber', 'Uber');
    await page.getByText('Nenhum dia de Uber em janeiro').waitFor();
    await shot('uber-vazio');
    await register({ 'Dia trabalhado': '2027-01-02', 'Valor bruto recebido': '180', 'Gasolina do dia (opcional)': '35', 'Observação (opcional)': 'Chuva à tarde' });
    await dialog.getByText('Líquido estimado de R$ 145,00').waitFor();
    await shot('uber-formulario');
    await submit();
    await day('2027-01-04', '220', '40');
    await day('2027-01-06', '150', '30');
    assert.match(await text(page.locator('.hero')), /445,00 3 dias trabalhados Total bruto R\$ 550,00 Gasolina usada no trabalho R\$ 105,00 Ganho líquido estimado R\$ 445,00 Média bruta por dia R\$ 183,33 Média líquida por dia R\$ 148,33/);
    assert.equal(await panel('Dias trabalhados').locator('.row').count(), 3);
    assert.match(await text(panel('Dias trabalhados').locator('.row').last()), /Gasolina R\$ 35,00 Líquido R\$ 145,00 Chuva à tarde R\$ 180,00/);
  });

  await step('o bruto está em Entradas uma vez, e a gasolina do dia não é despesa', async () => {
    assert.match(await totals('entradas', 'Entradas'), /Recebido R\$ 550,00/);
    assert.equal(await page.locator('.row').count(), 3);
    await go('saidas', 'Saídas');
    await page.getByText('Nenhuma despesa em janeiro').waitFor();
  });

  await step('abastecimentos: litros, preço por litro, média e o que foi para o Uber', async () => {
    await go('gasolina', 'Gasolina');
    await register({ Data: '2027-01-03', 'Valor total pago': '200', 'Litros (opcional)': '3,2,5' });
    await dialog.getByRole('button', { name: 'Adicionar' }).click();
    await dialog.getByText('Confira os litros').waitFor();
    await field('Litros (opcional)').fill('32,5');
    await dialog.getByText('R$ 6,154/L').waitFor();
    await shot('gasolina-formulario');
    await submit();
    await fill('2027-01-07', '100');
    assert.match(await text(page.locator('.hero')), /300,00 2 abastecimentos Média por abastecimento R\$ 150,00 Litros informados 32,5 L Preço médio R\$ 6,154\/L Usado no Uber R\$ 105,00 Outros usos R\$ 195,00/);
    assert.match(await totals('saidas', 'Saídas'), /Previsto no mês R\$ 300,00 Pago R\$ 300,00/);
  });

  await step('relatório separa Uber e gasolina, sem somar de novo', async () => {
    await go('relatorios', 'Relatórios');
    assert.match(await text(panel('Entradas e saídas')), /R\$ 550,00 em entradas, R\$ 300,00 em despesas e sobra de R\$ 250,00/);
    assert.match(await text(panel('Uber e gasolina').locator('.facts')), /Uber, bruto R\$ 550,00 Gasolina usada no Uber R\$ 105,00 Uber, líquido estimado R\$ 445,00 Total abastecido R\$ 300,00/);
    assert.match(await text(panel('Despesas por categoria')), /Gasolina R\$ 300,00/);
    await shot('relatorios');
  });

  await step('no cartão: abastecimento em janeiro, despesa em fevereiro', async () => {
    await go('gasolina', 'Gasolina');
    await register({ Data: '2027-01-18', 'Valor total pago': '80' });
    await field('Forma de pagamento').selectOption('credit');
    await dialog.getByText('pesa nas saídas de fevereiro,').waitFor();
    await submit();
    assert.match(await text(page.locator('.hero')), /380,00 3 abastecimentos/);
    await page.getByText('Nubank, fatura de fevereiro').waitFor();
    assert.match(await totals('saidas', 'Saídas'), /Previsto no mês R\$ 300,00/);
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    assert.match(await text(page.locator('.summary')), /Previsto no mês R\$ 80,00/);
    await go('gasolina', 'Gasolina');
    await page.getByText('Nenhum abastecimento em fevereiro').waitFor();
    await page.getByRole('button', { name: 'Mês anterior' }).click();
    // O próximo já sugere a mesma forma de pagamento.
    await register({});
    assert.equal(await field('Forma de pagamento').inputValue(), 'credit');
    await page.keyboard.press('Escape');
    await closed();
    await shot('gasolina');
  });

  await step('trocar o cartão por Pix, e voltar: cada mês com o valor certo', async () => {
    await go('gasolina', 'Gasolina');
    await page.locator('.row-main', { hasText: 'Nubank' }).click();
    await field('Forma de pagamento').selectOption('pix');
    await submit('Salvar');
    assert.match(await totals('saidas', 'Saídas'), /Pago R\$ 380,00/);
    await go('gasolina', 'Gasolina');
    await page.locator('.row-main', { hasText: '18 jan' }).click();
    await field('Forma de pagamento').selectOption('credit');
    await submit('Salvar');
    assert.match(await totals('saidas', 'Saídas'), /Previsto no mês R\$ 300,00/);
    await go('gasolina', 'Gasolina');
  });

  await step('meses separados, virada do ano e comparação', async () => {
    await page.getByRole('button', { name: 'Mês anterior' }).click();
    await register({});
    assert.equal(await field('Data').inputValue(), '2026-12-01');
    await field('Data').fill('2026-12-31');
    await field('Valor total pago').fill('250');
    await field('Forma de pagamento').selectOption('pix');
    await submit();
    assert.match(await text(page.locator('.hero')), /250,00 1 abastecimento /);
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    assert.match(await text(panel('Mês a mês')), /R\$ 130,00 a mais que em dezembro/);
    await go('uber', 'Uber');
    await page.getByRole('button', { name: 'Mês anterior' }).click();
    await day('2026-12-31', '90', '10');
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    assert.match(await text(panel('Mês a mês')), /jan.* 3 R\$ 550,00 R\$ 105,00 R\$ 445,00 dez.* 1 R\$ 90,00 R\$ 10,00 R\$ 80,00/i);
    await shot('uber');
  });

  await step('data futura e valor vazio são recusados; repetir o dia avisa', async () => {
    await register({ 'Dia trabalhado': '2027-01-21' });
    await dialog.getByRole('button', { name: 'Adicionar' }).click();
    await dialog.getByText('Informe um valor maior que zero.').waitFor();
    await field('Valor bruto recebido').fill('10');
    await dialog.getByText('Essa data ainda não chegou.').waitFor();
    await field('Dia trabalhado').fill('2027-01-06');
    await dialog.getByText('Já existe um ganho de R$ 150,00').waitFor();
    await page.keyboard.press('Escape');
    await closed();
  });

  await step('editar e apagar um dia, e desfazer', async () => {
    await panel('Dias trabalhados').locator('.row-main').first().click();
    await field('Valor bruto recebido').fill('170');
    await field('Gasolina do dia (opcional)').fill('');
    await submit('Salvar');
    assert.match(await text(page.locator('.hero')), /Total bruto R\$ 570,00 Gasolina usada no trabalho R\$ 75,00/);
    await panel('Dias trabalhados').locator('.row-main').first().click();
    await dialog.getByRole('button', { name: 'Apagar' }).click();
    await dialog.getByRole('button', { name: /^Apagar/ }).click();
    await closed();
    await page.locator('.hero').getByText('R$ 400,00').waitFor();
    await page.getByRole('button', { name: 'Desfazer' }).click();
    await page.locator('.hero').getByText('R$ 570,00').waitFor();
    assert.match(await totals('entradas', 'Entradas'), /Recebido R\$ 570,00/);
  });

  await step('pelo formulário completo: responsável fixo e a gasolina continua informativa', async () => {
    await page.locator('.row-main').first().click();
    assert.equal(await dialog.getByRole('radiogroup', { name: 'Responsável' }).count(), 0);
    await field('Gasolina do dia (opcional)').fill('50');
    await dialog.getByText('Líquido estimado de').waitFor();
    await shot('formulario-completo');
    await submit('Salvar');
    assert.match(await text(page.locator('.summary')), /Recebido R\$ 570,00/);
    await go('saidas', 'Saídas');
    await page.getByRole('button', { name: 'Mês anterior' }).click();
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await page.locator('.row-main', { hasText: '32,5 L' }).click();
    await field('Litros (opcional)').fill('30');
    await submit('Salvar');
    await page.getByText('30 L').waitFor();
  });

  await step('meta de renda extra pelo bruto, com o líquido ao lado', async () => {
    await go('planejamento/renda', 'Planejamento');
    assert.match(await text(panel('Uber do Gui')), /R\$ 570,00 .*Total bruto R\$ 570,00 .*Líquido estimado/);
    await shot('renda');
  });

  await step('celular: barra igual, atalhos em Mais e no botão +', async () => {
    await page.setViewportSize({ width: 375, height: 760 });
    await go('hoje', 'Hoje');
    assert.equal(await text(page.locator('.tabbar')), 'Hoje Entradas Saídas Plano Mais');
    await page.locator('.tabbar').getByRole('button', { name: 'Mais' }).click();
    assert.deepEqual((await dialog.getByRole('link').allInnerTexts()).slice(0, 3), ['Uber', 'Gasolina', 'Visão geral']);
    if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/mais.png` }); }
    await dialog.getByRole('link', { name: 'Uber' }).click();
    await closed();
    await page.locator('.fab').click();
    await dialog.getByRole('heading', { name: 'Dia de Uber' }).waitFor();
    await page.keyboard.press('Escape');
    await go('hoje', 'Hoje');
    await page.locator('.fab').click();
    if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/mais-botao.png` }); }
    await dialog.getByRole('button', { name: /^Abastecimento/ }).click();
    await dialog.getByRole('heading', { name: 'Abastecimento' }).waitFor();
    await page.keyboard.press('Escape');
    for (const [path, title] of [['uber', 'Uber'], ['gasolina', 'Gasolina']]) {
      await go(path, title);
      for (const width of [320, 375]) {
        await page.setViewportSize({ width, height: 760 });
        await page.waitForTimeout(150);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} cabe em ${width}px`);
      }
    }
  });
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  await server.close();
}
