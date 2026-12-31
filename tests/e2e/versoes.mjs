// Compila como a Vercel compila (produção e prévia) e confere o que cada pessoa vê.
// Uso: npm run test:versions       (SHOTS=pasta salva telas)
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
process.env.VITE_STORE = 'local';
const { version } = JSON.parse(await readFile('src/domain/releases.json', 'utf8'))[0];
const root = await mkdtemp(join(tmpdir(), 'fin-dash-'));
const browser = await chromium.launch();
const shots = process.env.SHOTS;
const servers = [];
const step = async (name, run) => { await run(); console.log(`✓ ${name}`); };

async function publish(stage, port) {
  process.env.VERCEL_ENV = stage;
  const outDir = join(root, stage);
  await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } });
  servers.push(await preview({ logLevel: 'error', build: { outDir }, preview: { port, strictPort: true } }));
  return { url: `http://localhost:${port}/`, file: JSON.parse(await readFile(join(outDir, 'version.json'), 'utf8')) };
}
async function open(url, options) {
  const context = await browser.newContext({ locale: 'pt-BR', viewport: { width: 1280, height: 900 }, ...options });
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  await page.goto(url);
  await page.locator('h1').waitFor();
  return { context, page };
}
const dot = (page) => page.getByRole('img', { name: 'Novidades' });

try {
  const production = await publish('production', 5195);
  const pre = await publish('preview', 5196);

  await step('cada publicação leva a própria identificação', () => {
    assert.deepEqual(production.file, { version, stage: 'production' });
    assert.deepEqual(pre.file, { version, stage: 'preview' });
  });

  await step('produção: indicador até abrir as novidades, e não volta depois', async () => {
    const { context, page } = await open(production.url);
    await dot(page).first().waitFor();
    await page.locator('.sidebar').getByRole('link', { name: /Configurações/ }).click();
    await page.getByRole('heading', { name: 'Novidades da atualização' }).waitFor();
    await page.getByText(new RegExp(`FIN-DASH v${version}, publicada em \\d{2}/\\d{2}/\\d{4}`)).waitFor();
    await page.getByRole('heading', { name: 'Novas funções' }).waitFor();
    if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/novidades.png`, fullPage: true }); }
    assert.equal(await dot(page).count(), 0);
    await page.reload();
    await page.locator('h1').waitFor();
    assert.equal(await dot(page).count(), 0);
    await page.getByRole('button', { name: 'Ocultar' }).click();
    assert.equal(await page.getByRole('heading', { name: 'Novas funções' }).count(), 0);
    // O registro é por pessoa.
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('novidades'))), ['fin-dash:novidades:gui']);
    await context.close();
  });

  await step('celular mostra a mesma versão, com o indicador em Mais', async () => {
    const { context, page } = await open(production.url, { viewport: { width: 375, height: 812 } });
    await page.locator('.tabbar').getByRole('button', { name: /Mais/ }).click();
    if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/novidades-mais.png` }); }
    await page.getByRole('dialog').getByRole('link', { name: /Configurações/ }).click();
    await page.getByText(`FIN-DASH v${version}, publicada em`).waitFor();
    if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/novidades-celular.png` }); }
    await context.close();
  });

  await step('prévia: diz que não foi publicada e não anuncia nada', async () => {
    const { context, page } = await open(pre.url);
    assert.equal(await dot(page).count(), 0);
    await page.goto(`${pre.url}#/config`);
    await page.getByText(`FIN-DASH v${version}, ainda não publicada.`).waitFor();
    assert.equal(await page.getByText('publicada em').count(), 0);
    await context.close();
  });

  await step('app aberto descobre a versão nova só quando o site a publica', async () => {
    const answer = async (body) => {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await context.route('**/version.json', (r) => r.fulfill({ json: body }));
      const page = await context.newPage();
      const asked = page.waitForResponse('**/version.json');
      await page.goto(production.url);
      await asked;
      await page.waitForTimeout(300);
      const count = await page.getByText('A versão 99.0 do FIN-DASH está disponível.').count();
      await context.close();
      return count;
    };
    assert.equal(await answer({ version: '99.0', stage: 'production' }), 1);
    assert.equal(await answer({ version: '99.0', stage: 'preview' }), 0);
    assert.equal(await answer({ version, stage: 'production' }), 0);
  });
  console.log('\nTodos os cenários passaram.');
} finally {
  await browser.close();
  await Promise.all(servers.map((s) => s.close()));
  await rm(root, { recursive: true, force: true });
}
