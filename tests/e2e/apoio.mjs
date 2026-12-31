// Apoio aos testes com dois aparelhos: app em desenvolvimento, emuladores do Firebase e regras reais.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
process.env.VITE_EMULATOR = '1';
const server = await createServer({ server: { port: 5198 }, logLevel: 'error' });
await server.listen();
const base = 'http://localhost:5198/';
const browser = await chromium.launch();
const shots = process.env.SHOTS;
export const problems = [];

// "Bearer owner" ignora as regras no emulador, como o console do Firebase.
const root = 'http://127.0.0.1:8080/v1/projects/demo-fin-dash/databases/(default)/documents';
export const admin = (path, init = {}) => fetch(`${root}/${path}`, {
  ...init, headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
});
export const member = (person) => admin(`members?documentId=${person}@example.com`, {
  method: 'POST', body: JSON.stringify({ fields: { person: { stringValue: person } } }),
});
export const documents = async (name) => ((await (await admin(`households/gui-tati/${name}?pageSize=300`)).json()).documents ?? [])
  .map((d) => Object.fromEntries(Object.entries(d.fields).map(([k, v]) => [k, v.integerValue ? Number(v.integerValue) : Object.values(v)[0]])));
export const entry = async (name) => (await documents('entries')).find((d) => d.description === name);
for (const person of ['gui', 'tati']) assert.ok((await member(person)).ok);

export async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.fail(`não aconteceu: ${what}`);
}
export const go = (page, hash) => page.evaluate((h) => { location.hash = h; }, `#/${hash}`);
export async function newContext(options) {
  const context = await browser.newContext({ locale: 'pt-BR', viewport: { width: 1200, height: 900 }, acceptDownloads: true, ...options });
  context.setDefaultTimeout(12000);
  return context;
}
export async function openPage(context, email) {
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(`${base}?email=${email}`);
  return page;
}
export async function enter(email, { context } = {}) {
  context ??= await newContext();
  const page = await openPage(context, email);
  await page.getByRole('button', { name: 'Entrar com Google' }).click();
  return { context, page };
}
export const dialog = (page) => page.getByRole('dialog');
export const closed = (page) => dialog(page).waitFor({ state: 'detached' });

/** No celular, entradas e saídas são abertas pelo botão +. */
export const openNew = async (page, name) => {
  const button = page.locator('.page-header').getByRole('button', { name });
  const fab = page.locator('.fab');
  await button.or(fab).filter({ visible: true }).first().waitFor();
  await ((await button.isVisible()) ? button : fab).click();
};
export async function addExpense(page, name, amount, card) {
  await go(page, 'saidas');
  await openNew(page, 'Nova despesa');
  await dialog(page).getByLabel('Valor em reais').fill(amount);
  await dialog(page).getByLabel('Nome da despesa', { exact: true }).fill(name);
  await dialog(page).getByLabel('Categoria', { exact: true }).selectOption({ label: 'Mercado' });
  if (card) await dialog(page).getByLabel('Forma de pagamento').selectOption('credit');
  if (typeof card === 'string') await dialog(page).getByLabel('Cartão', { exact: true }).selectOption({ label: card });
  await dialog(page).getByRole('button', { name: 'Adicionar' }).click();
  await closed(page);
}
export async function editAmount(page, name, amount) {
  await page.locator('.row-main', { hasText: name }).click();
  await dialog(page).getByLabel('Valor em reais').fill(amount);
  await dialog(page).getByRole('button', { name: 'Salvar' }).click();
  await closed(page);
}
export async function pay(page, amount) {
  await go(page, 'cartoes');
  await page.getByRole('button', { name: 'Pagar fatura' }).click();
  await dialog(page).getByLabel('Valor pago').fill(amount);
  await dialog(page).getByRole('button', { name: 'Registrar pagamento' }).click();
  await closed(page);
}
export async function leave(page) {
  await go(page, 'config');
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await dialog(page).getByRole('button', { name: /^Sair/ }).click();
  await page.getByRole('button', { name: 'Entrar com Google' }).waitFor();
}
/** Tudo que o navegador guarda para este site, em um texto só. */
export const everythingStored = (page) => page.evaluate(async () => {
  const out = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })];
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((r) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); });
    for (const store of db.objectStoreNames) {
      out.push(JSON.stringify(await new Promise((r) => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => r(q.result); })));
    }
    db.close();
  }
  for (const key of await caches.keys()) out.push(key);
  return out.join('\n');
});
export const step = async (name, run) => {
  await run();
  console.log(`✓ ${name}`);
};
// Corta só o Firestore: o navegador acha que tem internet, como em um Wi-Fi sem saída.
export const cut = (context) => context.route(/127\.0\.0\.1:8080/, (r) => r.abort());
export const uncut = (context) => context.unroute(/127\.0\.0\.1:8080/);

/** Tela no computador, no celular e no modo escuro, depois das animações. */
export async function shot(page, name) {
  if (!shots) return;
  const size = page.viewportSize();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shots}/${name}.png` });
  await page.setViewportSize({ width: 375, height: 740 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${shots}/${name}-celular.png` });
  await page.emulateMedia({ colorScheme: null });
  await page.setViewportSize(size);
}

export async function finish(run) {
  try {
    await run();
    assert.deepEqual(problems, [], 'erros na página');
    console.log('\nTodos os cenários passaram.');
  } finally {
    await browser.close();
    await server.close();
  }
}
