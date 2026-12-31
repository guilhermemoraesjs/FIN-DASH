import { describe, expect, it } from 'vitest';
import {
  changeCycle, contribute, createEntry, deleteEntry, draftFrom, payInvoice, setSettled, updateEntry,
} from '../src/domain/commands';
import { exportBackup, parseBackup } from '../src/domain/backup';
import { findProblems } from '../src/domain/schema';
import { same } from '../src/domain/merge';
import type { Account, Entry, Op } from '../src/domain/types';
import { setArchived } from '../src/domain/archive';
import { Device, FakeServer, pair, tick } from './fakes';
import { card, expense, fullDatabase, goal, income } from './helpers';

const credit = { method: 'credit', cardId: 'nu' } as const;
const item = (d: Device, month = '2026-07', name = 'Mercado') => d.ledger.occurrences(month).find((o) => o.description === name)!;
const edit = (d: Device, patch: object, scope: 'one' | 'following' = 'one', month = '2026-07') => {
  const o = item(d, month);
  return d.run((l) => updateEntry(o, { ...draftFrom(o), ...patch }, scope, l));
};
/** Os dois aparelhos com a mesma despesa, já sincronizada. */
async function shared(draft = {}, base = {}) {
  const world = await pair(base);
  world.gui.run((l) => createEntry(expense(draft), l));
  await world.settle();
  return world;
}
const stored = (server: FakeServer) => server.db.entries[0];

describe('alterações simultâneas em campos diferentes', () => {
  it('Gui muda o valor e Tati, sem internet, marca como pago: ficam os dois', async () => {
    const { server, gui, tati, settle } = await shared();
    tati.disconnect();
    tati.run(() => setSettled(item(tati), true, '2026-07-10'));
    edit(gui, { amount: 15000 });
    await gui.idle();
    await tati.connect();
    await settle();
    expect(stored(server)).toMatchObject({ amount: 15000, settled: true, settledOn: '2026-07-10' });
    expect([gui, tati].map((d) => d.seen.problems.length)).toEqual([0, 0]);
    expect(gui.seen.db).toEqual(tati.seen.db);
  });
  it('vale também para um mês de repetição que ainda não tinha documento', async () => {
    const { server, gui, tati, settle } = await shared({ repeat: 'recurring' });
    expect(server.db.entries).toEqual([]);
    tati.disconnect();
    tati.run(() => setSettled(item(tati, '2026-08'), true, '2026-07-10'));
    edit(gui, { amount: 15000 }, 'one', '2026-08');
    await gui.idle();
    await tati.connect();
    await settle();
    expect(stored(server)).toMatchObject({ amount: 15000, settled: true });
  });
  it('reajuste de toda a repetição alcança o mês que o outro pagou sem saber', async () => {
    const { server, gui, tati, settle } = await shared({ repeat: 'recurring' });
    tati.disconnect();
    tati.run(() => setSettled(item(tati, '2026-09'), true, '2026-07-10'));
    edit(gui, { amount: 25000 }, 'following', '2026-08');
    await gui.idle();
    await tati.connect();
    await settle();
    expect(stored(server)).toMatchObject({ amount: 25000, settled: true });
    expect(gui.ledger.summary('2026-10').expensePlanned).toBe(25000);
  });
  it('painel aberto há tempo não devolve o valor antigo ao salvar', async () => {
    const { server, gui, tati, settle } = await shared();
    const opened = gui.ledger;
    const o = item(gui);
    edit(tati, { amount: 15000 });
    await settle();
    gui.run((l) => updateEntry(o, { ...draftFrom(o), notes: 'combinado' }, 'one', l), opened);
    await settle();
    expect(stored(server)).toMatchObject({ amount: 15000, notes: 'combinado' });
  });
});

describe('conflitos reais', () => {
  async function conflict() {
    const world = await shared();
    world.tati.disconnect();
    edit(world.tati, { amount: 20000, notes: 'da Tati' });
    edit(world.gui, { amount: 15000 });
    await world.gui.idle();
    await world.tati.connect();
    return world;
  }
  it('o mesmo campo pergunta, sem gravar nada', async () => {
    const { server, gui, tati } = await conflict();
    expect(stored(server)).toMatchObject({ amount: 15000, notes: '' });
    const [change] = tati.seen.problems;
    expect(change.problem).toMatchObject({ kind: 'edited', canForce: true, differences: [{ fields: ['amount'] }] });
    expect(tati.ledger.summary('2026-07').expensePlanned).toBe(15000);
    expect(gui.seen.problems).toEqual([]);
  });
  it('a pergunta continua lá depois de fechar e reabrir o app', async () => {
    const { tati } = await conflict();
    await tati.open();
    expect(tati.seen.problems).toHaveLength(1);
  });
  it.each([['mine', 20000], ['theirs', 15000]] as const)('escolher %s resolve só o campo em disputa', async (choice, amount) => {
    const { server, gui, tati, settle } = await conflict();
    tati.store.resolve(tati.seen.problems[0].id, choice);
    await settle();
    expect(stored(server)).toMatchObject({ amount, notes: 'da Tati' });
    expect([tati.seen.pending, same(gui.seen.db, tati.seen.db)]).toEqual([0, true]);
  });
  it('se o outro mudar de novo antes da resposta, pergunta outra vez', async () => {
    const { server, gui, tati, settle } = await conflict();
    tati.disconnect();
    tati.store.resolve(tati.seen.problems[0].id, 'mine');
    edit(gui, { amount: 17000 });
    await gui.idle();
    await tati.connect();
    await settle();
    expect(stored(server).amount).toBe(17000);
    expect(tati.seen.problems).toHaveLength(1);
  });
  it('o que veio depois espera a decisão sobre o que veio antes', async () => {
    const { server, tati, settle } = await conflict();
    edit(tati, { tag: 'depois' });
    tati.run((l) => createEntry(expense({ description: 'Outra' }), l));
    await tati.idle().catch(() => {});
    expect(server.db.entries.map((e) => [e.description, e.tag])).toEqual(expect.arrayContaining([['Mercado', ''], ['Outra', '']]));
    tati.store.resolve(tati.seen.problems[0].id, 'theirs');
    await settle();
    expect(server.db.entries.find((e) => e.description === 'Mercado')).toMatchObject({ amount: 15000, tag: 'depois' });
  }, 15000);
  it('apagar o que o outro acabou de mudar pergunta', async () => {
    const { server, gui, tati, settle } = await shared();
    tati.disconnect();
    tati.run((l) => deleteEntry(item(tati), 'one', l));
    edit(gui, { amount: 15000 });
    await gui.idle();
    await tati.connect();
    expect(server.db.entries).toHaveLength(1);
    tati.store.resolve(tati.seen.problems[0].id, 'mine');
    await settle();
    expect(server.db.entries).toHaveLength(0);
  });
  it('mudar o que o outro apagou pergunta, e insistir recria', async () => {
    const { server, gui, tati, settle } = await shared();
    tati.disconnect();
    edit(tati, { amount: 1 });
    gui.run((l) => deleteEntry(item(gui), 'one', l));
    await gui.idle();
    await tati.connect();
    expect(tati.seen.problems[0].problem!.kind).toBe('deleted');
    tati.store.resolve(tati.seen.problems[0].id, 'mine');
    await settle();
    expect(server.db.entries).toMatchObject([{ amount: 1 }]);
  });
  it('pagar um mês de uma repetição apagada pergunta, e insistir guarda como avulso', async () => {
    const { server, gui, tati, settle } = await shared({ repeat: 'recurring' });
    tati.disconnect();
    tati.run(() => setSettled(item(tati), true, '2026-07-10'));
    gui.run((l) => deleteEntry(item(gui), 'all', l));
    await gui.idle();
    await tati.connect();
    expect(server.db.entries).toEqual([]);
    tati.store.resolve(tati.seen.problems[0].id, 'mine');
    await settle();
    expect(server.db.entries).toMatchObject([{ seriesId: null, index: null, settled: true }]);
    expect(findProblems(server.db as never)).toEqual([]);
  });
  it('apagar a repetição inteira avisa se o outro pagou um mês nesse meio-tempo', async () => {
    const { server, gui, tati, settle } = await shared({ repeat: 'recurring' });
    tati.disconnect();
    tati.run((l) => deleteEntry(item(tati), 'all', l));
    gui.run(() => setSettled(item(gui), true, '2026-07-10'));
    await gui.idle();
    await tati.connect();
    expect(server.db.series).toHaveLength(1);
    tati.store.resolve(tati.seen.problems[0].id, 'mine');
    await settle();
    expect([server.db.series, server.db.entries]).toEqual([[], []]);
  });
  it('um marca como pago e o outro passa para o cartão: a mistura não faz sentido, então pergunta', async () => {
    const { server, gui, tati } = await shared();
    tati.disconnect();
    tati.run(() => setSettled(item(tati), true, '2026-07-10'));
    edit(gui, credit);
    await gui.idle();
    await tati.connect();
    expect(tati.seen.problems).toHaveLength(1);
    expect(findProblems(server.db as never)).toEqual([]);
  });
  it('dois reajustes diferentes da mesma repetição perguntam', async () => {
    const { gui, tati } = await shared({ repeat: 'recurring' });
    tati.disconnect();
    edit(tati, { amount: 20000 }, 'following', '2026-09');
    edit(gui, { amount: 15000 }, 'following', '2026-08');
    await gui.idle();
    await tati.connect();
    expect(tati.seen.problems[0].problem!.differences[0].fields).toEqual(['revisions']);
  });
  it('dias do cartão mudam juntos', async () => {
    const { server, gui, tati } = await pair();
    tati.disconnect();
    // Sozinhas, as duas mudanças caberiam juntas, mas formariam um ciclo que ninguém escolheu.
    tati.run(() => [{ type: 'set', collection: 'cards', doc: { ...changeCycle(card, 15, 27, '2026-07-10'), name: 'Roxinho' } }]);
    gui.run(() => [{ type: 'set', collection: 'cards', doc: { ...changeCycle(card, 1, 22, '2026-07-10'), limit: 1 } }]);
    await gui.idle();
    await tati.connect();
    expect(tati.seen.problems).toHaveLength(1);
    expect(server.db.cards[0]).toMatchObject({ closingDay: 1, dueDay: 22, limit: 1, name: 'Nubank' });
  });
});

describe('pagamentos simultâneos', () => {
  const pay = (d: Device, amount: number) => d.run((l) => payInvoice(l.invoice('nu', '2026-07')!, amount, '2026-07-10', null, l.today));
  const paid = (server: FakeServer) => server.db.payments.map((p) => p.amount).sort((a, b) => a - b);

  it('R$ 100 e R$ 200 na mesma fatura, no mesmo instante: ficam R$ 300', async () => {
    const { server, gui, tati, settle } = await shared({ ...credit, amount: 30000 });
    pay(gui, 10000);
    pay(tati, 20000);
    await settle();
    expect(paid(server)).toEqual([10000, 20000]);
    expect(tati.ledger.invoice('nu', '2026-07')).toMatchObject({ paid: 30000, status: 'paid' });
  });
  it('o mesmo com os dois sem internet', async () => {
    const { server, gui, tati } = await shared({ ...credit, amount: 30000 });
    gui.disconnect();
    tati.disconnect();
    pay(gui, 10000);
    pay(tati, 10000);
    await Promise.all([gui.connect(), tati.connect()]);
    expect(paid(server)).toEqual([10000, 10000]);
  });
  it('os dois pagando a fatura inteira: o segundo é avisado antes de gravar', async () => {
    const { server, gui, tati, settle } = await shared({ ...credit, amount: 30000 });
    tati.disconnect();
    pay(tati, 30000);
    pay(gui, 30000);
    await gui.idle();
    await tati.connect();
    expect(paid(server)).toEqual([30000]);
    expect(tati.seen.problems[0].problem!.message).toMatch(/passa R\$\s300,00 do total/);
    tati.store.resolve(tati.seen.problems[0].id, 'mine');
    await settle();
    expect(paid(server)).toEqual([30000, 30000]);
    expect(gui.ledger.invoice('nu', '2026-07')!.credit).toBe(30000);
  });
  it('resposta perdida não duplica o pagamento', async () => {
    const { server, gui } = await shared({ ...credit, amount: 30000 });
    const first = gui.commits;
    gui.fail = (n) => (n === first ? 'after' : null);
    pay(gui, 10000);
    await gui.idle();
    expect(paid(server)).toEqual([10000]);
    expect(gui.seen.pending).toBe(0);
  });
  it('desfazer remove só o próprio pagamento', async () => {
    const { server, gui, tati, settle } = await shared({ ...credit, amount: 30000 });
    const mine = pay(gui, 10000);
    pay(tati, 20000);
    await settle();
    gui.undo(mine);
    await settle();
    expect(paid(server)).toEqual([20000]);
  });
  it('retiradas simultâneas não deixam a meta negativa', async () => {
    const { server, gui, tati } = await pair({ goals: [goal] });
    const take = (d: Device) => d.run((l) => contribute(goal, { amount: -4000, date: '2026-07-10', month: null, person: d.me }, l));
    tati.disconnect();
    take(tati);
    take(gui);
    await gui.idle();
    await tati.connect();
    expect(server.db.contributions).toHaveLength(1);
    expect(tati.seen.problems[0].problem!.kind).toBe('check');
  });
});

describe('arquivar com os dois usando', () => {
  const archive = (d: Device, collection: 'cards' | 'goals' | 'accounts') =>
    d.run((l) => [{ type: 'set', collection, doc: setArchived(l.db[collection][0], true) } as Op]);

  it('cartão arquivado por um enquanto o outro, sem internet, compra nele: nada se perde', async () => {
    const { server, gui, tati, settle } = await pair();
    tati.disconnect();
    tati.run((l) => createEntry(expense(credit), l));
    archive(gui, 'cards');
    await gui.idle();
    await tati.connect();
    await settle();
    expect(server.db.cards[0].active).toBe(false);
    expect(gui.ledger.invoice('nu', '2026-07')!.total).toBe(10000);
    expect(tati.seen.problems).toEqual([]);
  });
  it('arquivar e mudar o limite ao mesmo tempo: ficam os dois', async () => {
    const { server, gui, tati, settle } = await pair();
    tati.disconnect();
    archive(tati, 'cards');
    gui.run((l) => [{ type: 'set', collection: 'cards', doc: { ...l.db.cards[0], limit: 777 } }]);
    await gui.idle();
    await tati.connect();
    await settle();
    expect(server.db.cards[0]).toMatchObject({ active: false, limit: 777 });
  });
  it('desfazer a criação de um cadastro arquiva, mesmo se o outro já usou', async () => {
    const { server, gui, tati, settle } = await pair();
    const account: Account = { id: 'nova', name: 'Nova', institution: '', type: 'cash', person: 'gui', active: true };
    const created = gui.run(() => [{ type: 'set', collection: 'accounts', doc: account }]);
    await settle();
    tati.run((l) => createEntry(expense({ accountId: 'nova' }), l));
    gui.undo(created);
    await settle();
    expect(server.db.accounts).toEqual([{ ...account, active: false }]);
    expect(findProblems(server.db as never)).toEqual([]);
  });
  it('desfazer a mudança de uma categoria inicial devolve a original', async () => {
    const { server, gui, settle } = await pair();
    const original = gui.ledger.category('exp-lazer')!;
    const change = gui.run(() => [{ type: 'set', collection: 'categories', doc: setArchived(original, true) }]);
    await settle();
    expect(gui.ledger.category('exp-lazer')!.active).toBe(false);
    gui.undo(change);
    await settle();
    expect(server.db.categories).toEqual([original]);
  });
});

describe('fila e aparelho', () => {
  it('registro sem internet sobrevive a fechar o app e chega depois', async () => {
    const { server, gui, tati } = await pair();
    tati.disconnect();
    tati.run((l) => createEntry(expense({ description: 'Offline' }), l));
    await tick(5);
    await tati.open();
    expect(item(tati, '2026-07', 'Offline')).toBeTruthy();
    expect(server.db.entries).toEqual([]);
    await tati.connect();
    expect(item(gui, '2026-07', 'Offline')).toBeTruthy();
  });
  it('recusa do servidor aparece como pendência, nunca some', async () => {
    const { server, gui } = await pair();
    gui.fail = () => 'refuse';
    gui.run((l) => createEntry(expense(), l));
    await gui.idle();
    expect(gui.seen.problems[0].problem!.kind).toBe('rejected');
    gui.fail = () => null;
    gui.store.resolve(gui.seen.problems[0].id, 'mine');
    await gui.idle();
    expect(server.db.entries).toHaveLength(1);
  });
  it('depois de sair, nada volta a ser gravado no aparelho', async () => {
    const { gui } = await shared();
    gui.disconnect();
    gui.run((l) => createEntry(expense({ description: 'Tarde demais' }), l));
    gui.store.close();
    await gui.vault.wipe();
    await tick(350);
    expect([await gui.vault.owner(), await gui.vault.readDatabase(), await gui.vault.readChanges()]).toEqual([null, null, []]);
    await expect(gui.vault.saveDatabase(gui.seen.db)).rejects.toThrow();
  });
  it('outra conta no mesmo aparelho não herda nada', async () => {
    const { gui } = await shared();
    await tick(350);
    expect(await gui.vault.readDatabase()).not.toBeNull();
    await gui.vault.open('tati', 'tati');
    expect([await gui.vault.readDatabase(), await gui.vault.readChanges()]).toEqual([null, []]);
  });
  it('desfazer preserva o que o outro mudou em outro campo', async () => {
    const { server, gui, tati, settle } = await shared();
    const change = edit(gui, { notes: 'x' });
    await settle();
    edit(tati, { amount: 7000 });
    await settle();
    gui.undo(change);
    await settle();
    expect(stored(server)).toMatchObject({ notes: '', amount: 7000 });
  });
});

describe('restauração', () => {
  const many = () => {
    const db = fullDatabase();
    const base = db.entries.find((e) => !e.seriesId)!;
    db.entries.push(...Array.from({ length: 1000 }, (_, i): Entry => ({ ...base, id: `m${i}`, description: `Item ${i}` })));
    return parseBackup(exportBackup(db));
  };
  async function world(base = {}) {
    const w = await pair({ cards: [], ...base });
    const before = structuredClone(w.server.db);
    return { ...w, before, backup: many() };
  }
  const sorted = (db: object) => Object.fromEntries(Object.entries(db).map(([k, v]) => [k, [...v].sort((a, b) => (a.id < b.id ? -1 : 1))]));

  it('devolve tudo, em vários lotes, e o aviso aos outros aparelhos some no fim', async () => {
    const { server, gui, tati, backup } = await world();
    const seen: unknown[] = [];
    server.listeners.add(() => seen.push(server.marker?.by ?? null));
    const plan = await gui.store.planRestore(backup);
    expect(await gui.store.restore(plan)).toEqual({ result: 'done' });
    expect(sorted(server.db)).toEqual(sorted(backup));
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.slice(0, -1).every((s) => s === 'gui')).toBe(true);
    expect([seen.at(-1), gui.seen.restore, tati.seen.restore]).toEqual([null, null, null]);
    expect((await gui.store.planRestore(backup)).parts).toEqual([]);
  });
  it('mantém o que só existe no app', async () => {
    const extra = { id: 'z', name: 'Nova', institution: '', type: 'cash', person: 'gui', active: true } as const;
    const { server, gui, backup } = await world({ accounts: [extra] });
    const plan = await gui.store.planRestore(backup);
    expect(plan).toMatchObject({ untouched: 1, updated: 0 });
    await gui.store.restore(plan);
    expect(server.db.accounts).toContainEqual(extra);
  });
  // Cada ponto de falha, em cada forma de falhar.
  for (const failure of ['before', 'refuse'] as const) for (const at of [0, 1, 2]) {
    it(`falha "${failure}" no lote ${at + 1}: tudo volta ao que era`, async () => {
      const { server, gui, before, backup } = await world();
      const plan = await gui.store.planRestore(backup);
      const first = gui.commits;
      gui.fail = (n) => (n >= first + at && n < first + at + (failure === 'before' ? 3 : 1) ? failure : null);
      expect(await gui.store.restore(plan)).toMatchObject({ result: 'undone', kept: 0 });
      expect(sorted(server.db)).toEqual(sorted(before));
      expect([server.marker, gui.seen.restore]).toEqual([null, null]);
    });
  }
  it('resposta perdida não estraga: o lote é reconhecido e segue', async () => {
    const { server, gui, backup } = await world();
    const plan = await gui.store.planRestore(backup);
    const first = gui.commits;
    gui.fail = (n) => (n === first + 1 ? 'after' : null);
    expect(await gui.store.restore(plan)).toEqual({ result: 'done' });
    expect(sorted(server.db)).toEqual(sorted(backup));
  });
  for (const mode of ['apply', 'undo'] as const) {
    it(`internet cai no meio: os dois são avisados, e dá para ${mode === 'apply' ? 'terminar' : 'desfazer'} depois de reabrir`, async () => {
      const { server, gui, tati, before, backup } = await world();
      const plan = await gui.store.planRestore(backup);
      const first = gui.commits;
      gui.fail = (n) => (n > first ? 'before' : null);
      expect(await gui.store.restore(plan)).toMatchObject({ result: 'stopped' });
      expect(gui.seen.restore).toMatchObject({ step: 'stopped' });
      expect(tati.seen.restore).toMatchObject({ step: 'elsewhere', by: 'gui' });
      gui.fail = () => null;
      await gui.open();
      expect(gui.seen.restore).toMatchObject({ step: 'stopped' });
      await expect(gui.store.planRestore(backup)).rejects.toThrow(/parou no meio/);
      expect((await gui.store.finishRestore(mode)).result).toBe(mode === 'apply' ? 'done' : 'undone');
      expect(sorted(server.db)).toEqual(sorted(mode === 'apply' ? backup : before));
      expect([server.marker, gui.seen.restore, tati.seen.restore]).toEqual([null, null, null]);
    });
  }
  it('se o aparelho que começou se perder, restaurar o mesmo arquivo em outro conclui', async () => {
    const { server, gui, tati, backup } = await world();
    const plan = await gui.store.planRestore(backup);
    const first = gui.commits;
    gui.fail = (n) => (n > first ? 'before' : null);
    await gui.store.restore(plan);
    expect(await tati.store.restore(await tati.store.planRestore(backup))).toEqual({ result: 'done' });
    expect(sorted(server.db)).toEqual(sorted(backup));
    expect(tati.seen.restore).toBeNull();
  });
  it('alteração da Tati durante a restauração não é atropelada', async () => {
    const { server, gui, tati, backup } = await world();
    await gui.store.restore(await gui.store.planRestore(backup));
    const old = structuredClone(backup);
    old.accounts[0].name = 'Nome antigo';
    const plan = await gui.store.planRestore(old);
    tati.run((l) => [{ type: 'set', collection: 'accounts', doc: { ...l.db.accounts[0], name: 'Nome da Tati' } }]);
    await tati.idle();
    expect(await gui.store.restore(plan)).toMatchObject({ result: 'undone', reason: expect.stringMatching(/alterado/) });
    expect(server.db.accounts[0].name).toBe('Nome da Tati');
  });
  it('desfazer não apaga o cadastro restaurado que a Tati já usou', async () => {
    const { server, gui, tati, backup } = await world();
    const plan = await gui.store.planRestore(backup);
    const first = gui.commits;
    gui.fail = (n) => (n > first ? 'before' : null);
    expect(await gui.store.restore(plan)).toMatchObject({ result: 'stopped' });
    // Uma despesa nova na categoria e uma retirada na meta que só existem por causa da restauração.
    tati.run((l) => createEntry(expense({ description: 'Veterinário', categoryId: 'k' }), l));
    tati.run((l) => contribute(l.db.goals[0], { amount: 100, date: '2026-07-10', month: null, person: 'tati' }, l));
    await tati.idle();
    gui.fail = () => null;
    expect(await gui.store.finishRestore('undo')).toMatchObject({ result: 'undone', kept: 2 });
    expect(server.db.categories.map((c) => c.id)).toEqual(['k']);
    expect(server.db.goals.map((g) => g.id)).toEqual(['g']);
    expect(server.db.entries.map((e) => e.description)).toEqual(['Veterinário']);
    expect(server.db.cards).toEqual([]);
    expect([findProblems(server.db as never), server.marker]).toEqual([[], null]);
  });
  it('recusa começar sem internet ou com alterações por enviar', async () => {
    const { gui, backup } = await world();
    gui.disconnect();
    await expect(gui.store.planRestore(backup)).rejects.toThrow(/internet/);
    gui.run((l) => createEntry(income(), l));
    gui.online = true;
    gui.fail = () => 'refuse';
    await gui.connect();
    await expect(gui.store.planRestore(backup)).rejects.toThrow(/não enviadas/);
  });
});

it('uso aleatório: nenhum valor se perde e os dois terminam iguais', async () => {
  let seed = 11;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  for (let round = 0; round < 12; round++) {
    const { server, gui, tati, settle } = await pair();
    const created = new Set<string>();
    const payments: number[] = [];
    gui.run((l) => createEntry(expense({ ...credit, description: 'Base', amount: 9_000_000 }), l));
    gui.run((l) => createEntry(expense({ repeat: 'recurring', description: 'Aluguel' }), l));
    await settle();
    for (let step = 0; step < 25; step++) {
      const d = rnd(2) ? gui : tati;
      const kind = rnd(7);
      if (kind === 0) d.disconnect();
      else if (kind === 1) await d.connect();
      else if (kind === 2) {
        const amount = 1 + rnd(9000);
        payments.push(amount);
        d.run((l) => payInvoice(l.invoice('nu', '2026-07')!, amount, '2026-07-10', null, l.today));
      } else if (kind === 3) {
        created.add(`n${round}-${step}`);
        d.run((l) => createEntry(expense({ description: `n${round}-${step}` }), l));
      } else {
        const o = item(d, `2026-0${8 + rnd(2)}`, 'Aluguel');
        if (!o) continue;
        if (kind === 4) d.run(() => setSettled(o, !o.settled, '2026-07-10'));
        else d.run((l) => updateEntry(o, { ...draftFrom(o), ...(kind === 5 ? { amount: 1000 + rnd(5) } : { notes: `${rnd(5)}` }) }, rnd(4) ? 'one' : 'following', l));
      }
      if (rnd(3) === 0) await tick(1);
    }
    await gui.connect();
    await tati.connect();
    for (let i = 0; i < 40 && [gui, tati].some((d) => d.seen.problems.length); i++) {
      for (const d of [gui, tati]) if (d.seen.problems[0]) d.store.resolve(d.seen.problems[0].id, rnd(2) ? 'mine' : 'theirs');
      await settle();
    }
    expect([gui.seen.pending, tati.seen.pending]).toEqual([0, 0]);
    expect(same(gui.seen.db, server.db) && same(tati.seen.db, server.db)).toBe(true);
    expect(server.db.payments.map((p) => p.amount).sort()).toEqual([...payments].sort());
    expect(server.db.entries.filter((e) => created.has(e.description))).toHaveLength(created.size);
    expect(findProblems(server.db as never)).toEqual([]);
  }
}, 30000);
