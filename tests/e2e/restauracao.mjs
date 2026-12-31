// Backup e restauração pela interface, com falhas em pontos escolhidos.
// Uso: npm run test:restore        (SHOTS=pasta salva telas)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  addExpense, admin, dialog, documents, enter, finish, go, shot, step,
} from './apoio.mjs';

await finish(async () => {
  const gui = await enter('gui@example.com');
  await gui.page.getByText('Comecem pelo que se repete').waitFor();
  await addExpense(gui.page, 'Feira livre', '120');

  let saved;
  await step('backup baixado e restaurado em vários lotes devolve tudo', async () => {
    const { page } = gui;
    await go(page, 'config');
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar backup' }).click()]);
    saved = JSON.parse(readFileSync(await file.path(), 'utf8'));
    const model = saved.data.entries.find((e) => e.description === 'Feira livre');
    // Volume para passar de um lote.
    for (let i = 0; i < 900; i++) saved.data.entries.push({ ...model, id: `volume-${i}`, description: `Volume ${i}` });
    saved.data.accounts.push({ id: 'conta', name: 'Itaú', institution: '', type: 'checking', person: 'gui', active: true });
  });
  const choose = (page, data) => page.locator('input[type=file]').setInputFiles({
    name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)),
  });
  const total = async () => {
    const q = await admin('households/gui-tati:runAggregationQuery', { method: 'POST', body: JSON.stringify({ structuredAggregationQuery: {
      structuredQuery: { from: [{ collectionId: 'entries' }] }, aggregations: [{ alias: 'n', count: {} }] } }) });
    return Number((await q.json())[0].result.aggregateFields.n.integerValue);
  };
  const before = await total();

  await step('arquivo corrompido é recusado inteiro, dizendo o motivo', async () => {
    const bad = structuredClone(saved);
    bad.data.entries.at(-1).accountId = 'inexistente';
    await choose(gui.page, bad);
    await gui.page.getByText(/nada foi restaurado.*Volume 899.*a conta não existe/).waitFor();
    assert.equal(await total(), before);
  });

  await step('falha no meio da restauração desfaz o que já tinha entrado', async () => {
    await choose(gui.page, saved);
    await dialog(gui.page).getByText('está íntegro').waitFor();
    await shot(gui.page, 'restaurar');
    // O primeiro lote entra; o segundo chega com um nome vazio, e as regras recusam o lote inteiro.
    let commits = 0;
    await gui.context.route(/documents:commit/, (route) => {
      const body = route.request().postData() ?? '';
      if (++commits !== 2) return route.continue();
      const broken = body.replace(/"stringValue":"Volume \d+"/, '"stringValue":""');
      assert.notEqual(broken, body);
      return route.continue({ postData: broken });
    });
    await dialog(gui.page).getByRole('button', { name: /^Restaurar/ }).click();
    await gui.page.getByText('A restauração foi desfeita').waitFor({ timeout: 60000 });
    assert.ok(commits > 2);
    assert.equal(await total(), before);
    await gui.context.unroute(/documents:commit/);
  });

  await step('queda total no meio: os dois são avisados, e terminar depois completa', async () => {
    const other = await enter('tati@example.com');
    await choose(gui.page, saved);
    let commits = 0;
    await gui.context.route(/documents:commit/, (route) => (++commits > 1 ? route.abort() : route.continue()));
    await dialog(gui.page).getByRole('button', { name: /^Restaurar/ }).click();
    await gui.page.getByText('parou no meio, e os totais podem estar errados').waitFor({ timeout: 90000 });
    await other.page.getByText('Gui começou uma restauração').waitFor();
    await shot(gui.page, 'parou');
    await gui.context.unroute(/documents:commit/);
    await gui.page.reload();
    await gui.page.getByRole('button', { name: 'Terminar' }).click({ timeout: 20000 });
    await gui.page.getByText('Backup restaurado por completo').waitFor({ timeout: 60000 });
    assert.equal(await total(), before + 900);
    await other.page.getByText('Gui começou uma restauração').waitFor({ state: 'detached' });
    await other.context.close();
  });

  await step('restaurar de novo o mesmo arquivo não muda nada', async () => {
    await go(gui.page, 'config');
    await choose(gui.page, saved);
    await dialog(gui.page).getByText('já está igual no app').waitFor();
  });
});
