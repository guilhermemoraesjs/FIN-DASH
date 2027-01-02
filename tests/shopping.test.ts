import { describe, expect, it } from 'vitest';
import { exportBackup, parseBackup } from '../src/domain/backup';
import { deleteEntry, draftFrom, updateEntry } from '../src/domain/commands';
import { invalidField } from '../src/domain/schema';
import { asksExpense, expenseExists, markBought, PURCHASE_CATEGORIES, registerExpense, shoppingList } from '../src/domain/shopping';
import { emptyDatabase, type Database, type Purchase } from '../src/domain/types';
import { pair } from './fakes';
import { expense, purchase, Sim, TODAY } from './helpers';

const M = '2026-07';
const priced = (over: Partial<Purchase> = {}) => purchase({ amount: 12990, ...over });
const money = (sim: Sim) => [sim.db.entries, sim.db.series, sim.ledger.summary(M)];
const item = (sim: { ledger: Sim['ledger'] }) => sim.ledger.db.purchases[0];
const register = (over = {}) => (l: Sim['ledger']) =>
  registerExpense(l.db.purchases[0], expense({ description: l.db.purchases[0].name, amount: l.db.purchases[0].amount ?? 1, ...over }), l, TODAY);

describe('lista do mês', () => {
  it('separa por mês, por situação e por categoria, na ordem da tela', () => {
    const db = {
      ...emptyDatabase(), purchases: [
        purchase({ id: '1', name: 'Vela', category: 'gifts' }), priced({ id: '2', name: 'vassoura' }), purchase({ id: '3', name: 'Água sanitária' }),
        priced({ id: '4', bought: true, boughtOn: TODAY }), purchase({ id: '5', month: '2026-06', bought: true, boughtOn: '2026-06-02' }),
      ],
    };
    const list = shoppingList(db, M);
    expect(list.pending.map((g) => [g.category, g.items.map((i) => i.name)])).toEqual([['home', ['Água sanitária', 'vassoura']], ['gifts', ['Vela']]]);
    expect(list).toMatchObject({ pendingCount: 3, boughtCount: 1, estimate: 12990, unpriced: 2 });
    expect(shoppingList(db, '2026-06')).toMatchObject({ pendingCount: 0, boughtCount: 1 });
    expect(shoppingList(db, '2026-08')).toMatchObject({ pendingCount: 0, boughtCount: 0 });
  });
  it('aceita as sete categorias, com e sem os campos opcionais', () => {
    expect(PURCHASE_CATEGORIES).toHaveLength(7);
    for (const category of PURCHASE_CATEGORIES) expect(invalidField('purchases', purchase({ category }))).toBeNull();
    expect(invalidField('purchases', priced({ person: 'tati', notes: 'x' }))).toBeNull();
    expect(invalidField('purchases', purchase({ bought: true }))).toBe('boughtOn');
  });
});

describe('compra e despesa', () => {
  it('marcar e desmarcar não muda nenhum número', () => {
    const sim = new Sim(TODAY, { purchases: [priced()] });
    const before = money(sim);
    sim.run(() => markBought(item(sim), true, TODAY));
    expect(item(sim)).toMatchObject({ bought: true, boughtOn: TODAY, expenseId: null });
    expect(money(sim)).toEqual(before);
    sim.run(() => markBought(item(sim), false, TODAY));
    expect(item(sim)).toEqual(priced());
    expect(money(sim)).toEqual(before);
  });
  it('só pergunta quando há valor e ainda não há despesa', () => {
    const db = emptyDatabase();
    expect(asksExpense(db, purchase())).toBe(false);
    expect(asksExpense(db, priced())).toBe(true);
    expect(asksExpense(db, priced({ bought: true, boughtOn: TODAY }))).toBe(false);
  });
  it('registrar cria uma despesa e marca o item; desmarcar e marcar de novo não pergunta outra vez', () => {
    const sim = new Sim(TODAY, { purchases: [priced()] }).run(register());
    expect(sim.ledger.expenses(M)).toMatchObject([{ description: 'Liquidificador', amount: 12990 }]);
    expect(item(sim)).toMatchObject({ bought: true, expenseId: sim.db.entries[0].id });
    sim.run(() => markBought(item(sim), false, TODAY));
    expect(asksExpense(sim.db, item(sim))).toBe(false);
  });
  it('apagar a despesa em Saídas libera um novo registro', () => {
    const sim = new Sim(TODAY, { purchases: [priced()] }).run(register());
    sim.run((l) => deleteEntry(l.expenses(M)[0], 'one', l)).run(() => markBought(item(sim), false, TODAY));
    expect(expenseExists(sim.db, item(sim))).toBe(false);
    expect(asksExpense(sim.db, item(sim))).toBe(true);
  });
  it('parcelada, no cartão ou transformada em repetição depois, continua ligada ao item', () => {
    const parcels = new Sim(TODAY, { purchases: [priced()] }).run(register({ method: 'credit', cardId: 'nu', repeat: 'installments', installments: 3 }));
    expect(parcels.db.series).toHaveLength(1);
    expect(expenseExists(parcels.db, item(parcels))).toBe(true);
    const sim = new Sim(TODAY, { purchases: [priced()] }).run(register());
    sim.run((l) => updateEntry(l.expenses(M)[0], { ...draftFrom(l.expenses(M)[0]), repeat: 'recurring' }, 'one', l));
    expect([sim.db.entries.length, sim.db.series.length]).toEqual([0, 1]);
    expect(expenseExists(sim.db, item(sim))).toBe(true);
  });
});

describe('dois aparelhos', () => {
  it('os dois registram a mesma compra sem internet: fica uma despesa só, e não há como insistir', async () => {
    const { server, gui, tati, settle } = await pair({ purchases: [priced()] });
    gui.disconnect();
    tati.disconnect();
    gui.run(register({ person: 'gui' }));
    tati.run(register({ person: 'tati', repeat: 'installments' }));
    await gui.connect();
    await tati.connect();
    await settle();
    expect([server.db.entries.length, server.db.series.length]).toEqual([1, 0]);
    const [problem] = tati.seen.problems;
    expect(problem.problem).toMatchObject({ kind: 'check', canForce: false });
    tati.store.resolve(problem.id, 'mine');
    await settle();
    expect([server.db.entries.length, server.db.series.length]).toEqual([1, 0]);
    tati.store.resolve(tati.seen.problems[0].id, 'theirs');
    await settle();
    expect(tati.seen.problems).toEqual([]);
    expect(tati.seen.db.purchases).toEqual(gui.seen.db.purchases);
  });
  const SINGLE = {}, PARCELS = { repeat: 'installments' }, MONTHLY = { repeat: 'recurring' };
  const PAIRS: [string, object, object][] = [
    ['simples e simples', SINGLE, SINGLE], ['parcelada e parcelada', PARCELS, PARCELS], ['recorrente e recorrente', MONTHLY, MONTHLY],
    ['simples e parcelada', SINGLE, PARCELS], ['parcelada e simples', PARCELS, SINGLE], ['simples e recorrente', SINGLE, MONTHLY],
    ['recorrente e simples', MONTHLY, SINGLE], ['parcelada e recorrente', PARCELS, MONTHLY], ['recorrente e parcelada', MONTHLY, PARCELS],
  ];
  const count = ({ db }: { db: Database }) => db.entries.length + db.series.length;
  it.each(PAIRS)('ao mesmo tempo, com internet, %s: uma despesa só, e um dos dois é avisado', async (_name, first, second) => {
    const { server, gui, tati, settle } = await pair({ purchases: [priced()] });
    gui.run(register({ person: 'gui', ...first }));
    tati.run(register({ person: 'tati', ...second }));
    await settle();
    expect(count(server)).toBe(1);
    const problems = [...gui.seen.problems, ...tati.seen.problems];
    expect(problems.map((c) => c.problem)).toMatchObject([{ kind: 'check', canForce: false }]);
    // A recusada também some da tela de quem a enviou.
    expect([count(gui.seen), count(tati.seen)]).toEqual([1, 1]);
  });
  it.each(PAIRS)('registrada e com o item apagado enquanto o outro estava sem internet, %s: a segunda nunca entra', async (_name, first, second) => {
    const { server, gui, tati, settle } = await pair({ purchases: [priced()] });
    tati.disconnect();
    tati.run(register({ person: 'tati', ...second }));
    gui.run(register({ person: 'gui', ...first }));
    await gui.idle();
    gui.run(() => [{ type: 'delete', collection: 'purchases', id: 'item' }]);
    await gui.idle();
    const saved = server.db;
    await tati.connect();
    await settle();
    const [change] = tati.seen.problems;
    expect(change.problem).toMatchObject({ kind: 'check', canForce: false });
    expect(change.problem!.message).toMatch(/já foi registrada como despesa.*“Liquidificador”.*Gui.*item foi apagado/);
    // Insistir não adianta; descartar resolve.
    tati.store.resolve(change.id, 'mine');
    await settle();
    expect(server.db).toEqual(saved);
    tati.store.resolve(tati.seen.problems[0].id, 'theirs');
    await settle();
    expect(tati.seen.problems).toEqual([]);
    expect(server.db).toEqual(saved);
  });
  it('item apagado sem despesa: registrar continua possível, depois de confirmar', async () => {
    const { server, gui, tati, settle } = await pair({ purchases: [priced()] });
    tati.disconnect();
    tati.run(register());
    gui.run(() => [{ type: 'delete', collection: 'purchases', id: 'item' }]);
    await gui.idle();
    await tati.connect();
    await settle();
    expect(tati.seen.problems[0].problem).toMatchObject({ kind: 'deleted', canForce: true });
    tati.store.resolve(tati.seen.problems[0].id, 'mine');
    await settle();
    expect(count(server)).toBe(1);
  });
  it('despesa que virou repetição depois de o item sair da lista ainda barra a segunda', async () => {
    const { server, gui, tati, settle } = await pair({ purchases: [priced()] });
    tati.disconnect();
    tati.run(register());
    gui.run(register());
    await gui.idle();
    gui.run(() => [{ type: 'delete', collection: 'purchases', id: 'item' }]);
    gui.run((l) => updateEntry(l.expenses(M)[0], { ...draftFrom(l.expenses(M)[0]), repeat: 'recurring' }, 'one', l));
    await gui.idle();
    await tati.connect();
    await settle();
    expect([server.db.entries.length, server.db.series.length]).toEqual([0, 1]);
    expect(tati.seen.problems[0].problem).toMatchObject({ canForce: false });
  });
  it('desfazer uma exclusão não traz de volta a despesa se o outro já registrou a compra', async () => {
    const { server, gui, tati, settle } = await pair({ purchases: [priced()] });
    gui.run(register());
    await settle();
    const removed = gui.run((l) => deleteEntry(l.expenses(M)[0], 'one', l));
    await settle();
    tati.run(register(PARCELS));
    await settle();
    gui.undo(removed);
    await settle();
    expect([server.db.entries.length, server.db.series.length]).toEqual([0, 1]);
    expect(gui.seen.problems[0].problem).toMatchObject({ canForce: false });
  });
  it('mudar o tipo da despesa registrada e editá-la continuam funcionando', async () => {
    const { server, gui, tati, settle } = await pair({ purchases: [priced()] });
    gui.run(register());
    await settle();
    tati.run((l) => updateEntry(l.expenses(M)[0], { ...draftFrom(l.expenses(M)[0]), amount: 15000 }, 'one', l));
    await settle();
    gui.run((l) => updateEntry(l.expenses(M)[0], { ...draftFrom(l.expenses(M)[0]), repeat: 'installments' }, 'one', l));
    await settle();
    expect([server.db.entries.length, server.db.series.length]).toEqual([0, 1]);
    expect([...gui.seen.problems, ...tati.seen.problems]).toEqual([]);
  });
  it('a resposta se perde depois de gravar: o reenvio não duplica nem incomoda', async () => {
    const { server, gui, settle } = await pair({ purchases: [priced()] });
    gui.fail = (n) => (n === 0 ? 'after' : null);
    gui.run(register());
    await settle();
    expect(server.db.entries).toHaveLength(1);
    expect(gui.seen.problems).toEqual([]);
  });
  it('um só marca e o outro registra: comprado, com uma despesa', async () => {
    const { server, gui, tati, settle } = await pair({ purchases: [priced()] });
    tati.disconnect();
    tati.run((l) => markBought(l.db.purchases[0], true, TODAY));
    gui.run(register());
    await gui.idle();
    await tati.connect();
    await settle();
    expect(server.db.entries).toHaveLength(1);
    expect(server.db.purchases).toMatchObject([{ bought: true, expenseId: 'compra-item' }]);
    expect(tati.seen.problems).toEqual([]);
  });
  it('um marca e o outro muda a observação: ficam os dois', async () => {
    const { server, gui, tati, settle } = await pair({ purchases: [priced()] });
    tati.disconnect();
    tati.run((l) => [{ type: 'set', collection: 'purchases', doc: { ...l.db.purchases[0], notes: '220 V' } }]);
    gui.run((l) => markBought(l.db.purchases[0], true, TODAY));
    await gui.idle();
    await tati.connect();
    await settle();
    expect(server.db.purchases).toMatchObject([{ bought: true, notes: '220 V' }]);
  });
  it('desfazer o registro tira a despesa e devolve o item para pendente', async () => {
    const { server, gui, settle } = await pair({ purchases: [priced()] });
    const change = gui.run(register());
    await settle();
    gui.undo(change);
    await settle();
    expect(server.db.entries).toEqual([]);
    expect(server.db.purchases).toEqual([priced()]);
  });
});

it('backup de antes da lista de compras continua valendo', () => {
  const { purchases: _gone, ...old } = new Sim().db;
  const file = (version: number, data: object) => JSON.stringify({ app: 'fin-dash', version, data });
  expect(parseBackup(file(3, old)).purchases).toEqual([]);
  expect(() => parseBackup(file(4, old))).toThrow('incompleto');
  const db = { ...new Sim().db, purchases: [priced()] };
  expect(parseBackup(exportBackup(db)).purchases).toEqual(db.purchases);
});
