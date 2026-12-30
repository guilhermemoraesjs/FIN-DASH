// Dois aparelhos contra os emuladores do Firebase: login, regras, tempo real e uso sem internet.
// Uso: npm run test:sync
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
process.env.VITE_EMULATOR = '1';
const server = await createServer({ server: { port: 5198 }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();

// "Bearer owner" ignora as regras no emulador, como o console do Firebase.
for (const person of ['gui', 'tati']) {
  const response = await fetch(
    `http://127.0.0.1:8080/v1/projects/demo-fin-dash/databases/(default)/documents/members?documentId=${person}@example.com`,
    {
      method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { person: { stringValue: person } } }),
    });
  assert.ok(response.ok, await response.text());
}

async function enter(email) {
  const context = await browser.newContext({ locale: 'pt-BR', viewport: { width: 1200, height: 900 } });
  context.setDefaultTimeout(10000);
  const page = await context.newPage();
  await page.goto(`http://localhost:5198/?email=${email}`);
  await page.getByRole('button', { name: 'Entrar com Google' }).click();
  return { context, page };
}
const go = (page, hash) => page.evaluate((h) => { location.hash = h; }, `#/${hash}`);

async function addExpense(page, name, amount) {
  await go(page, 'saidas');
  await page.locator('.page-header').getByRole('button', { name: 'Nova despesa' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Valor em reais').fill(amount);
  await dialog.getByLabel('Nome da despesa', { exact: true }).fill(name);
  await dialog.getByLabel('Categoria', { exact: true }).selectOption({ label: 'Mercado' });
  await dialog.getByRole('button', { name: 'Adicionar' }).click();
  await dialog.waitFor({ state: 'detached' });
}

try {
  const stranger = await enter('estranho@example.com');
  await stranger.page.getByText('A conta estranho@example.com não tem acesso.').waitFor();
  await stranger.context.close();
  console.log('✓ e-mail fora da lista não entra');

  const [gui, tati] = await Promise.all([enter('gui@example.com'), enter('tati@example.com')]);
  await Promise.all([gui, tati].map(({ page }) => page.getByText('Comecem pelo que se repete').waitFor()));
  await go(tati.page, 'config');
  await tati.page.getByText('Você está usando como Tati').waitFor();
  console.log('✓ Gui e Tati entram, cada um com seu nome');

  await addExpense(gui.page, 'Feira', '120');
  await go(tati.page, 'saidas');
  await tati.page.getByText('Feira').waitFor();
  console.log('✓ lançamento do Gui aparece para a Tati na hora');

  await gui.context.setOffline(true);
  await addExpense(gui.page, 'Padaria sem internet', '30');
  await gui.page.getByText('Padaria sem internet').waitFor();
  await addExpense(tati.page, 'Farmácia', '80');
  assert.equal(await tati.page.getByText('Padaria sem internet').count(), 0);
  await gui.context.setOffline(false);
  await Promise.all([
    tati.page.getByText('Padaria sem internet').waitFor({ timeout: 40000 }),
    gui.page.getByText('Farmácia').waitFor({ timeout: 40000 }),
  ]);
  console.log('✓ registro sem internet é enviado depois, sem apagar o do outro');

  await tati.page.getByRole('button', { name: 'Marcar Feira como pago' }).click();
  await gui.page.getByRole('button', { name: 'Desmarcar Feira como pago' }).waitFor();
  await gui.page.reload();
  await gui.page.getByRole('button', { name: 'Desmarcar Feira como pago' }).waitFor();
  assert.match(await gui.page.locator('.totals').innerText(), /230,00/);
  console.log('✓ tudo continua lá depois de recarregar');
} finally {
  await browser.close();
  await server.close();
}
