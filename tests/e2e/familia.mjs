// Uma base só: o que um cadastra, o outro vê igual, em qualquer aparelho.
// Uso: npm run test:family         (SHOTS=pasta salva telas)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { addExpense, admin, closed, dialog, documents, enter, finish, go, leave, newContext, openNew, openPage, shot, step, until } from './apoio.mjs';

const { devices } = createRequire(import.meta.url)('playwright');
const PAGES = ['hoje', 'inicio', 'entradas', 'saidas', 'saidas/parcelas', 'compras', 'planejamento', 'planejamento/renda', 'planejamento/futuro',
  'planejamento/calendario', 'uber', 'gasolina', 'cartoes', 'cartoes/contas', 'relatorios', 'metas'];
const NAMES = ['entries', 'series', 'revisions', 'cards', 'accounts', 'categories', 'payments', 'goals', 'contributions', 'plans', 'purchases'];
const everything = async () => Object.fromEntries(await Promise.all(NAMES.map(async (n) => [n, await documents(n)])));

await finish(async () => {
  const phone = ({ defaultBrowserType: _, ...d }) => newContext(d);
  await step('a entrada tem um botão só, sem escolha de aparelho', async () => {
    const context = await newContext();
    const page = await openPage(context, 'gui@example.com');
    await page.getByRole('button', { name: 'Entrar com Google' }).waitFor();
    assert.equal(await page.getByRole('button').count(), 1);
    assert.equal(await page.getByRole('switch').count(), 0);
    assert.equal(await page.getByText(/compartilhado|outras pessoas/i).count(), 0);
    await shot(page, 'entrar');
    await context.close();
  });

  const gui = await enter('gui@example.com');
  const tati = await enter('tati@example.com', { context: await phone(devices['iPhone 15']) });
  const form = async (page, path, button, fill, submit) => {
    await go(page, path);
    await page.locator('h1').waitFor();
    await openNew(page, button);
    for (const [label, value] of Object.entries(fill)) await dialog(page).getByLabel(label, { exact: true }).fill(value);
    await dialog(page).getByRole('button', { name: submit }).click();
    await closed(page);
  };
  /** Cadastra um de cada tipo e confere, sem recarregar, no aparelho do outro. */
  const create = async (from, to, who) => {
    await form(from.page, 'cartoes', 'Novo cartão', { 'Nome do cartão': `Cartão ${who}`, 'Limite total': '5000', 'Dia do fechamento': '10', 'Dia do vencimento': '20' }, 'Salvar');
    await form(from.page, 'cartoes/contas', 'Nova conta', { 'Nome da conta': `Conta ${who}` }, 'Salvar');
    await form(from.page, 'metas', 'Nova meta', { 'Nome da meta': `Meta ${who}`, 'Valor desejado': '1000' }, 'Salvar');
    await addExpense(from.page, `Despesa ${who}`, '100');
    await addExpense(from.page, `Compra ${who}`, '60', `Cartão ${who}`);
    await form(from.page, 'entradas', 'Nova entrada', { 'Valor em reais': '900', Descrição: `Entrada ${who}` }, 'Adicionar');
    for (const [path, name] of [['cartoes', 'Cartão'], ['cartoes/contas', 'Conta'], ['metas', 'Meta'], ['saidas', 'Despesa'], ['entradas', 'Entrada']]) {
      await go(to.page, path);
      await to.page.getByText(`${name} ${who}`).first().waitFor();
    }
  };
  await step('Gui cadastra no computador, Tati vê no celular: cartão, conta, meta, despesa, compra e entrada', () => create(gui, tati, 'do Gui'));
  await step('Tati cadastra no celular, Gui vê no computador: os mesmos tipos', () => create(tati, gui, 'da Tati'));

  await step('um edita e paga o que o outro cadastrou', async () => {
    await go(tati.page, 'saidas');
    await tati.page.getByRole('button', { name: 'Marcar Despesa do Gui como pago' }).click();
    await go(gui.page, 'saidas');
    await gui.page.getByRole('button', { name: 'Desmarcar Despesa do Gui como pago' }).waitFor();
    await gui.page.locator('.row-main', { hasText: 'Despesa da Tati' }).click();
    await dialog(gui.page).getByLabel('Valor em reais').fill('130');
    await dialog(gui.page).getByRole('button', { name: 'Salvar' }).click();
    await closed(gui.page);
    await until(async () => (await documents('entries')).find((e) => e.description === 'Despesa da Tati').amount === 13000, 'edição do Gui');
    await tati.page.locator('.row', { hasText: 'Despesa da Tati' }).getByText('130,00').waitFor();
  });

  await step('quem é o responsável continua gravado, sem esconder nada do outro', async () => {
    const entries = await documents('entries');
    assert.deepEqual(['do Gui', 'da Tati'].map((w) => entries.find((e) => e.description === `Despesa ${w}`).person), ['gui', 'tati']);
    // Uma base só no banco inteiro.
    const homes = await (await admin('households?showMissing=true&pageSize=50')).json();
    assert.deepEqual(homes.documents.map((d) => d.name.split('/').pop()), ['gui-tati']);
  });

  const before = await everything();
  const read = async (page) => {
    const seen = {};
    for (const path of PAGES) {
      await go(page, path);
      await page.waitForTimeout(250);
      seen[path] = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    }
    return seen;
  };
  await step('aparelhos novos, conta do Gui e da Tati: todas as telas idênticas', async () => {
    const views = await Promise.all([
      enter('gui@example.com'), enter('tati@example.com'),
      enter('gui@example.com', { context: await phone(devices['Pixel 7']) }), enter('tati@example.com', { context: await phone(devices['Pixel 7']) }),
    ]);
    const seen = [];
    for (const v of views) { await v.page.locator('.agenda').waitFor(); }
    seen.push(...await Promise.all(views.map((v) => read(v.page))));
    assert.deepEqual(seen[0], seen[1]);
    assert.deepEqual(seen[2], seen[3]);
    assert.match(seen[0].saidas, /Despesa do Gui.*Despesa da Tati|Despesa da Tati.*Despesa do Gui/);
    await Promise.all(views.map((v) => v.context.close()));
  });

  await step('fechar a aba e voltar não pede login de novo', async () => {
    await gui.page.close();
    gui.page = await openPage(gui.context, 'gui@example.com');
    await gui.page.locator('.agenda').waitFor();
  });

  await step('sair limpa só o aparelho: a base continua inteira e volta igual ao entrar', async () => {
    await leave(gui.page);
    await tati.page.waitForTimeout(300);
    assert.deepEqual(await everything(), before);
    await gui.page.getByRole('button', { name: 'Entrar com Google' }).click();
    await gui.page.locator('.agenda').waitFor();
    const again = (await enter('tati@example.com'));
    await again.page.locator('.agenda').waitFor();
    const [a, b] = await Promise.all([read(gui.page), read(again.page)]);
    assert.deepEqual(a, b);
    assert.deepEqual(await everything(), before);
  });

  await step('com as regras anteriores à lista de compras, só ela fica fechada', async () => {
    const rules = readFileSync('firestore.rules', 'utf8');
    const old = rules.replace(/ *match \/purchases\/\{id\} \{[\s\S]*?\n {6}\}\n/, '');
    assert.ok(old.length < rules.length);
    const sent = await fetch('http://127.0.0.1:8080/emulator/v1/projects/demo-fin-dash:securityRules', {
      method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: old }] } }),
    });
    assert.ok(sent.ok);
    const { page } = await enter('gui@example.com');
    await page.locator('.agenda').waitFor();
    await go(page, 'compras');
    await page.getByText('A lista de compras ainda não foi liberada').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Adicionar item' }).filter({ visible: true }).count(), 0);
    await addExpense(page, 'Com regras antigas', '10');
    await until(async () => (await documents('entries')).some((e) => e.description === 'Com regras antigas'), 'despesa com as regras antigas');
    // O que depende dos planos, já publicados, continua disponível.
    await go(page, 'planejamento/renda');
    await page.getByRole('button', { name: 'Definir metas' }).waitFor();
  });
});
