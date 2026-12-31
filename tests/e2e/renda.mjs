// Classificação, renda extra e nomes livres pela interface, com data fixa e dados locais.
// Uso: npm run test:e2e            (SHOTS=pasta salva telas)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
process.env.VITE_STORE = 'local';
const server = await createServer({ server: { port: 5197 }, logLevel: 'error', cacheDir: 'node_modules/.vite-renda' });
await server.listen();
const base = 'http://localhost:5197/';
const shots = process.env.SHOTS;
const browser = await chromium.launch();
const problems = [];
const step = async (name, run) => { await run(); console.log(`✓ ${name}`); };

try {
  const context = await browser.newContext({ locale: 'pt-BR', viewport: { width: 1280, height: 900 } });
  context.setDefaultTimeout(6000);
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.clock.setFixedTime(new Date('2026-07-10T12:00:00'));
  await page.goto(base);
  const dialog = page.getByRole('dialog');
  const go = (path) => page.goto(`${base}#/${path}`);
  const field = (label) => dialog.getByLabel(label, { exact: true });
  const pick = (group, option) => dialog.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name: option, exact: true });
  const text = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ');
  const panel = (title) => page.locator('.panel', { has: page.getByRole('heading', { name: title, exact: true }) });
  const save = async (name = 'Adicionar') => { await dialog.getByRole('button', { name, exact: true }).click(); await dialog.waitFor({ state: 'detached' }); };
  const shot = async (name, target = page) => {
    if (!shots) return;
    await page.waitForTimeout(500);
    await target.screenshot({ path: `${shots}/${name}.png`, ...(target === page ? { fullPage: true } : {}) });
  };
  const newEntry = async (path, button) => { await go(path); await page.locator('.page-header').getByRole('button', { name: button }).click(); };
  const income = async (amount, source, more = async () => {}) => {
    await newEntry('entradas', 'Nova entrada');
    await field('Valor em reais').fill(amount);
    await field('Fonte').selectOption({ label: source });
    await more();
    await save();
  };

  await step('a classificação vem sugerida pela categoria e pode ser trocada', async () => {
    await newEntry('saidas', 'Nova despesa');
    await field('Valor em reais').fill('7000');
    await field('Nome da despesa').fill('Aluguel');
    await field('Categoria').selectOption({ label: 'Lazer' });
    assert.ok(await pick('Classificação', 'Outras').isChecked());
    await field('Categoria').selectOption({ label: 'Moradia' });
    assert.ok(await pick('Classificação', 'Essencial').isChecked());
    await shot('despesa');
    await save();
    await newEntry('saidas', 'Nova despesa');
    await field('Valor em reais').fill('1900');
    await field('Nome da despesa').fill('Manutenção do carro');
    await field('Categoria').selectOption({ label: 'Transporte' });
    await pick('Classificação', 'Outras').check();
    await save();
    await page.getByLabel('Classificação', { exact: true }).selectOption('other');
    assert.equal(await page.locator('.row').count(), 1);
    await page.getByText('Manutenção do carro').waitFor();
  });

  await step('nome já usado reaproveita categoria e classificação', async () => {
    await newEntry('saidas', 'Nova despesa');
    await field('Nome da despesa').fill('Manutenção do carro');
    assert.equal(await field('Categoria').locator('option:checked').innerText(), 'Transporte');
    assert.ok(await pick('Classificação', 'Outras').isChecked());
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
  });

  await step('o mês mostra quanto falta além dos salários', async () => {
    await income('5000', 'Salário do Gui');
    await income('3000', 'Salário da Tati');
    await go('planejamento');
    assert.match(await text(page.locator('.plan-table')), /Essenciais R\$ 7\.000,00 .*Outras R\$ 1\.900,00/);
    assert.match(await text(panel('Renda extra')), /é preciso ganhar R\$ 900,00 além/);
    await page.getByRole('link', { name: 'Detalhar' }).click();
    assert.match(await text(page.locator('.hero .facts')), /Total de despesas R\$ 8\.900,00 Receitas previsíveis R\$ 8\.000,00 .*Necessidade de renda extra R\$ 900,00/);
  });

  await step('divide R$ 900 em porcentagem e em reais', async () => {
    await page.getByRole('button', { name: 'Definir metas' }).click();
    await field('Meta do Uber').fill('600');
    await dialog.getByText('Faltam R$ 300,00 para cobrir').waitFor();
    await pick('Dividir em', 'Porcentagem').check();
    assert.equal(await field('Meta do Uber (%)').inputValue(), '67');
    await field('Meta de plantões (%)').fill('50');
    await dialog.getByText('As porcentagens passam de 100%.').waitFor();
    await pick('Dividir em', 'Reais').check();
    await field('Meta do Uber').fill('600');
    await field('Meta de plantões').fill('300');
    await field('Dias de Uber planejados').fill('6');
    await field('Plantões planejados').fill('1');
    await shot('metas');
    await save('Salvar');
    await page.getByText('As metas cobrem o total necessário.').waitFor();
    assert.match(await text(panel('Uber do Gui')), /Necessário por dia restante, bruto R\$ 100,00/);
  });

  await step('dia de Uber conta pelo bruto na meta e mostra o líquido', async () => {
    await page.getByRole('button', { name: 'Registrar dia' }).click();
    await field('Valor bruto recebido').fill('200');
    await field('Gasolina do dia (opcional)').fill('50');
    await dialog.getByText('Líquido estimado de R$ 150,00').waitFor();
    await shot('uber');
    await save();
    assert.match(await text(panel('Uber do Gui')), /R\$ 200,00 de R\$ 600,00 .*Total bruto R\$ 200,00 Gasolina usada no trabalho R\$ 50,00 Líquido estimado R\$ 150,00 Falta para a meta R\$ 400,00 Dias trabalhados 1 de 6 .*por dia restante, bruto R\$ 80,00/);
  });

  await step('plantão entra com o valor padrão, que pode ser outro', async () => {
    await page.getByRole('button', { name: 'Registrar plantão' }).click();
    assert.equal(await field('Valor em reais').inputValue(), '300,00');
    await field('Valor em reais').fill('350');
    await dialog.getByRole('switch', { name: 'Já foi recebida' }).check();
    await save();
    assert.match(await text(panel('Plantões da Tati')), /R\$ 350,00 de R\$ 300,00 .*Realizados 1 .*Plantões que faltam 0/);
    // 900 - 200 - 350: cada ganho conta uma vez.
    assert.match(await text(page.locator('.verdict')), /350,00/);
    assert.match(await text(page.locator('.hero .facts')), /já recebida R\$ 550,00 .*Falta gerar R\$ 350,00/);
    await shot('renda');
  });

  await step('outra entrada cria a fonte, que aparece na lista, no filtro e no relatório', async () => {
    const own = (name) => async () => { await field('Nome da fonte').fill(name); };
    await newEntry('entradas', 'Nova entrada');
    await field('Valor em reais').fill('10');
    await field('Fonte').selectOption({ label: 'Outra entrada…' });
    await dialog.getByRole('button', { name: 'Adicionar' }).click();
    await dialog.getByText('Dê um nome à fonte.').waitFor();
    await field('Nome da fonte').fill('Comissão CarpoLog');
    await shot('fonte');
    await save();
    await income('20', 'Outra entrada…', own('comissao carpolog'));
    await go('entradas');
    await page.getByLabel('Fonte', { exact: true }).selectOption({ label: 'Comissão CarpoLog' });
    assert.equal(await page.locator('.row').count(), 2);
    await shot('entradas');
    await go('relatorios');
    assert.match(await text(panel('Entradas por fonte')), /Comissão CarpoLog R\$ 30,00/);
    assert.match(await text(panel('Maiores despesas por nome')), /Manutenção do carro/);
    assert.match(await text(panel('Essenciais e outras')), /Essenciais R\$ 7\.000,00 R\$ 0,00 R\$ 7\.000,00/);
    await shot('relatorios');
  });

  await step('renomear a fonte muda em todos os lugares', async () => {
    await go('config');
    await page.getByRole('radio', { name: 'Entradas' }).check();
    await page.locator('.row-main', { hasText: 'Comissão CarpoLog' }).click();
    await field('Nome').fill('Comissões');
    await save('Salvar');
    await go('entradas');
    await page.getByLabel('Fonte', { exact: true }).selectOption({ label: 'Comissões' });
    assert.equal(await page.locator('.row').count(), 2);
  });

  await step('o mês seguinte começa sem metas nem ganhos', async () => {
    await go('planejamento/renda');
    await page.getByRole('button', { name: 'Próximo mês' }).click();
    await page.getByText('Mês coberto').waitFor();
    assert.match(await text(panel('Uber do Gui')), /Dias trabalhados 0/);
    await page.locator('.month-name').click();
    assert.match(await text(page.locator('.hero .facts')), /já recebida R\$ 550,00/);
  });

  if (shots) {
    await go('planejamento'); await shot('mes');
    await go('inicio'); await shot('inicio');
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: 'dark' });
    for (const p of ['planejamento/renda', 'planejamento', 'saidas', 'config']) { await go(p); await shot(`celular-${p.replace('/', '-')}`); }
  }
  assert.deepEqual(problems, [], 'erros no console');
  console.log('\nTodos os fluxos passaram.');
} finally {
  await browser.close();
  await server.close();
}
