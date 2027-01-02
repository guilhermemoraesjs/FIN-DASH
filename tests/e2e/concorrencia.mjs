// A mesma compra registrada pelos dois ao mesmo tempo, em dois navegadores, com o Firestore e as regras reais.
// Uso: npm run test:race         (SHOTS=pasta salva telas)
import assert from 'node:assert/strict';
import { closed, dialog, documents, enter, finish, go, openNew, shot, step, until } from './apoio.mjs';

const TYPES = ['Não repete', 'Parcelada', 'Recorrente'];
const PAIRS = TYPES.flatMap((a) => TYPES.map((b) => [a, b]));
const WARNING = 'precisa de decisão';
const COMMIT = /documents:commit/;

await finish(async () => {
  const gui = await enter('gui@example.com');
  const tati = await enter('tati@example.com');
  const both = [gui, tati];
  for (const { page } of both) {
    await page.locator('.page-header').first().waitFor();
    await go(page, 'compras');
  }
  let count = 0;
  const addItem = async () => {
    const name = `Compra ${++count}.`;
    await openNew(gui.page, 'Adicionar item');
    await dialog(gui.page).getByLabel('Nome do produto', { exact: true }).fill(name);
    await dialog(gui.page).getByLabel('Valor estimado (opcional)', { exact: true }).fill('300');
    await dialog(gui.page).getByRole('button', { name: 'Adicionar' }).click();
    await closed(gui.page);
    await until(async () => (await documents('purchases')).some((p) => p.name === name), 'item no servidor');
    return name;
  };
  const prepare = async ({ page }, name, type) => {
    await page.getByRole('button', { name: `Marcar ${name} como comprado`, exact: true }).click();
    await dialog(page).getByRole('button', { name: /^Sim, registrar/ }).click();
    await dialog(page).getByLabel('Categoria', { exact: true }).selectOption({ label: 'Mercado' });
    await dialog(page).getByRole('radio', { name: type, exact: true }).check();
  };
  const conclude = async ({ page }) => {
    await dialog(page).getByRole('button', { name: 'Adicionar' }).click();
    await closed(page);
  };
  /** Tudo que foi gravado para a compra, nos dois lugares possíveis. */
  const expenses = async (purchase) => (await Promise.all(['entries', 'series'].map(documents))).flat().filter((d) => d.id === `compra-${purchase.id}`);
  const discard = async ({ page }, details = []) => {
    await page.getByRole('button', { name: 'Resolver' }).click();
    await dialog(page).getByText('já foi registrada como despesa').waitFor();
    for (const text of details) await dialog(page).getByText(text).waitFor();
    assert.equal(await dialog(page).getByRole('button', { name: 'Gravar mesmo assim' }).count(), 0);
    if (details.length) await shot(page, `compra-repetida-${count}`);
    await dialog(page).getByRole('button', { name: 'Descartar a minha' }).click();
    await closed(page);
  };
  /** O registro do outro chegou antes do clique: o próprio formulário recusa, sem nada a decidir. */
  const refused = ({ page }) => page.locator('.toast', { hasText: 'já foi registrada como despesa' });
  const warned = async () => (await Promise.all(both.map((d) => d.page.getByText(WARNING).count()))).map(Boolean);

  for (const held of [false, true]) {
    for (const [a, b] of PAIRS) {
      await step(`${held ? 'os dois leem antes de qualquer um gravar' : 'clique simultâneo'}: ${a} e ${b}`, async () => {
        const name = await addItem();
        const purchase = (await documents('purchases')).find((p) => p.name === name);
        await prepare(gui, name, a);
        await prepare(tati, name, b);
        let waiting = 0;
        if (held) {
          // Cada gravação espera a outra chegar ao mesmo ponto: as duas transações já leram que não há despesa.
          let open;
          const gate = new Promise((r) => { open = r; });
          for (const { context } of both) {
            await context.route(COMMIT, async (route) => {
              if (++waiting === 2) open();
              await gate;
              await route.continue();
            });
          }
        }
        await Promise.all(both.map(conclude));
        const stopped = async () => (await Promise.all(both.map((d) => refused(d).count()))).map(Boolean);
        await until(async () => [...await warned(), ...held ? [] : await stopped()].some(Boolean), 'aviso para quem chegou depois');
        if (held) {
          assert.ok(waiting >= 2, 'as duas gravações precisam ter se encontrado');
          await Promise.all(both.map(({ context }) => context.unroute(COMMIT)));
        }
        const stored = await expenses(purchase);
        assert.equal(stored.length, 1);
        const late = await warned();
        const early = await stopped();
        assert.equal([...late, ...early].filter(Boolean).length, 1);
        console.log(`  ${late.includes(true) ? 'recusada pela transação' : 'recusada no formulário'}`);
        if (late.includes(true)) await discard(both[late.indexOf(true)]);
        else await refused(both[early.indexOf(true)]).getByRole('button', { name: 'OK' }).click();
        assert.deepEqual(await expenses(purchase), stored);
        await Promise.all(both.map(({ page }) => page.locator('.row', { hasText: name }).getByText('Despesa registrada').waitFor()));
      });
    }
  }

  for (const [a, b] of [['Não repete', 'Parcelada'], ['Parcelada', 'Não repete'], ['Recorrente', 'Parcelada'], ['Não repete', 'Não repete']]) {
    await step(`item registrado (${a}) e apagado; o outro, sem internet, registrou (${b}) e reconectou`, async () => {
      const name = await addItem();
      const purchase = (await documents('purchases')).find((p) => p.name === name);
      await tati.page.getByRole('button', { name: `Marcar ${name} como comprado`, exact: true }).waitFor();
      await tati.context.setOffline(true);
      await prepare(tati, name, b);
      await conclude(tati);
      await prepare(gui, name, a);
      await conclude(gui);
      await until(async () => (await expenses(purchase)).length === 1, 'despesa do Gui');
      await gui.page.locator('.row-main', { hasText: name }).click();
      await dialog(gui.page).getByRole('button', { name: 'Apagar' }).click();
      await dialog(gui.page).getByRole('button', { name: /continua em Saídas/ }).click();
      await closed(gui.page);
      await until(async () => !(await documents('purchases')).some((p) => p.id === purchase.id), 'item apagado');
      const stored = await expenses(purchase);
      await tati.context.setOffline(false);
      await tati.page.getByText(WARNING).waitFor({ timeout: 30000 });
      assert.deepEqual(await expenses(purchase), stored);
      await discard(tati, [`“${name}”, ${{ 'Não repete': 'simples', Parcelada: 'parcelada em 2 vezes', Recorrente: 'recorrente' }[a]}, de Gui. O item foi apagado da lista, mas a despesa continua em Saídas.`]);
      // Fechar e abrir de novo não reenvia nada.
      await tati.page.reload();
      await tati.page.getByRole('heading', { level: 1, name: 'Compras' }).waitFor();
      assert.deepEqual(await expenses(purchase), stored);
      assert.equal((await documents('purchases')).some((p) => p.id === purchase.id), false);
      await Promise.all(both.map(async ({ page }) => {
        await go(page, 'saidas');
        await page.locator('.row', { hasText: name }).first().waitFor();
        assert.equal(await page.locator('.row', { hasText: name }).count(), 1);
        await go(page, 'compras');
        await page.getByRole('heading', { level: 1, name: 'Compras' }).waitFor();
      }));
    });
  }
});
