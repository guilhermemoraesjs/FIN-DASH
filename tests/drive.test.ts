import { describe, expect, it } from 'vitest';
import { exportBackup, exportCsv, parseBackup } from '../src/domain/backup';
import { createEntry, deleteEntry, draftFrom, payInvoice, updateEntry, validateDraft, type EntryDraft } from '../src/domain/commands';
import { extraIncome, uberTotals } from '../src/domain/extra';
import { formatLiters, formatPrice, fuelMonth, lastFill, parseLiters, pricePerLiter, withFuelCategory } from '../src/domain/fuel';
import { mergeChange, invert, lookupIn, applyWrites, toChange } from '../src/domain/merge';
import { buildReport } from '../src/domain/reports';
import { invalidField } from '../src/domain/schema';
import { FUEL, UBER } from '../src/domain/seed';
import type { Doc } from '../src/domain/types';
import { expense, income, Sim } from './helpers';

const paid = (date: string) => ({ date, settled: true, settledOn: date });
const day = (date: string, amount: number, fuel = 0, over: Partial<EntryDraft> = {}) =>
  income({ description: 'Uber', categoryId: UBER, amount, fuel, ...paid(date), ...over });
const fill = (date: string, amount: number, liters?: number, over: Partial<EntryDraft> = {}) =>
  expense({ description: 'Gasolina', categoryId: FUEL, amount, liters, need: 'essential', ...paid(date), ...over });
const credit = { method: 'credit', cardId: 'nu', settled: false, settledOn: null } as const;
const add = (sim: Sim, ...drafts: EntryDraft[]) => drafts.reduce((s, d) => s.run((l) => {
  const next = d.categoryId === FUEL ? withFuelCategory(l) : { ops: [], ledger: l };
  return [...next.ops, ...createEntry(d, next.ledger)];
}), sim);
/** Os dias do pedido: 180/35, 220/40 e 150/30. */
const january = () => add(new Sim('2027-01-20'), day('2027-01-02', 18000, 3500), day('2027-01-04', 22000, 4000), day('2027-01-06', 15000, 3000));
const M = '2027-01';
const writesOf = (result: ReturnType<typeof mergeChange>) => {
  if (result.problem) throw new Error('conflito não esperado');
  return result.writes;
};

describe('Uber', () => {
  it('soma bruto, gasolina, líquido, dias e médias do mês', () => {
    const u = uberTotals(january().ledger, M);
    expect(u).toMatchObject({ gross: 55000, costs: 10500, net: 44500, average: 18333, netAverage: 14833 });
    expect(u.worked.size).toBe(3);
  });
  it('dois ganhos no mesmo dia contam um dia; o que ainda não entrou fica fora', () => {
    const sim = add(january(), day('2027-01-06', 5000, 1000), day('2027-01-25', 99900, 0, { settled: false, settledOn: null }));
    const u = uberTotals(sim.ledger, M);
    expect([u.gross, u.worked.size, u.items.length]).toEqual([60000, 3, 5]);
  });
  it('a gasolina do dia não muda entrada, despesa nem saldo', () => {
    const sim = january();
    const s = sim.ledger.summary(M);
    expect([s.incomeReceived, s.expensePlanned, s.projected]).toEqual([55000, 0, 55000]);
    const item = sim.ledger.incomes(M)[0];
    sim.run((l) => updateEntry(item, { ...draftFrom(item), fuel: 9999 }, 'one', l));
    expect(sim.ledger.summary(M)).toEqual(s);
  });
  it('gasolina maior que o ganho é aceita e dá líquido negativo; valor absurdo não', () => {
    expect(uberTotals(add(new Sim('2027-01-20'), day('2027-01-02', 1000, 1500)).ledger, M).net).toBe(-500);
    expect(validateDraft(day('2027-01-02', 1000, 10_000_000_001), january().ledger).fuel).toBeDefined();
  });
  it('é sempre do Gui, e a gasolina some ao trocar a fonte', () => {
    const sim = add(new Sim('2027-01-20'), day('2027-01-02', 1000, 300, { person: 'tati' }));
    const item = sim.ledger.incomes(M)[0];
    expect(item).toMatchObject({ person: 'gui', fuel: 300, amount: 1000 });
    sim.run((l) => updateEntry(item, { ...draftFrom(item), categoryId: 'inc-outras' }, 'one', l));
    expect('fuel' in sim.db.entries[0]).toBe(false);
  });
  it('editar, apagar e mudar o dia para outro ano atualizam os dois meses', () => {
    const sim = january();
    const [first, second] = sim.ledger.incomes(M);
    sim.run((l) => updateEntry(first, { ...draftFrom(first), amount: 20000, fuel: 0 }, 'one', l)).run((l) => deleteEntry(second, 'one', l));
    expect(uberTotals(sim.ledger, M)).toMatchObject({ gross: 35000, costs: 3000 });
    const last = sim.ledger.incomes(M)[1];
    sim.run((l) => updateEntry(last, { ...draftFrom(last), ...paid('2026-12-31') }, 'one', l));
    expect(uberTotals(sim.ledger, M)).toMatchObject({ gross: 20000, costs: 0 });
    expect(uberTotals(sim.ledger, '2026-12')).toMatchObject({ gross: 15000, costs: 3000 });
    expect(uberTotals(sim.ledger, '2027-02')).toMatchObject({ gross: 0, average: null, netAverage: null });
  });
  it('a meta de renda extra conta o bruto', () => {
    const sim = january().run(() => [{ type: 'set', collection: 'plans', doc: { id: M, goal: 100000, split: 'value', uber: 80000, shifts: null, uberDays: 5, shiftCount: 0, shiftValue: null } }]);
    expect(extraIncome(sim.ledger, M)).toMatchObject({ received: 55000, missing: 45000, uber: { received: 55000, missing: 25000, daily: 12500, net: 44500 } });
  });
  it('registro antigo com custos continua com o mesmo saldo', () => {
    const sim = add(new Sim('2027-01-20'), income({ categoryId: UBER, amount: 20000, costs: 4500, ...paid('2027-01-02') }));
    expect(sim.ledger.summary(M).incomeReceived).toBe(15500);
    expect(uberTotals(sim.ledger, M)).toMatchObject({ gross: 20000, costs: 4500, net: 15500 });
  });
});

describe('Gasolina', () => {
  it('total, quantidade, média, litros e preço só de quem informou litros', () => {
    const f = fuelMonth(add(new Sim('2027-01-20'), fill('2027-01-03', 20000, 32500), fill('2027-01-07', 10000)).ledger, M);
    expect(f).toMatchObject({ total: 30000, average: 15000, liters: 32500, price: 6154 });
    expect(f.items.map((o) => o.date)).toEqual(['2027-01-07', '2027-01-03']);
  });
  it('a categoria nasce com o primeiro abastecimento, uma vez só, e volta se estiver arquivada', () => {
    const sim = add(new Sim('2027-01-20'), fill('2027-01-03', 100), fill('2027-01-04', 100));
    expect(sim.db.categories.map((c) => c.id)).toEqual([FUEL]);
    sim.db = { ...sim.db, categories: [{ ...sim.db.categories[0], name: 'Combustível', active: false }] };
    add(sim, fill('2027-01-05', 100));
    expect(sim.db.categories).toMatchObject([{ name: 'Combustível', active: true }]);
    expect(fuelMonth(sim.ledger, M).items.length).toBe(3);
  });
  it('é despesa do Gui, paga no dia, e aparece uma vez em saídas', () => {
    const sim = add(new Sim('2027-01-20'), fill('2027-01-03', 20000, 32500, { person: 'tati' }));
    expect(sim.ledger.expenses(M)).toMatchObject([{ person: 'gui', amount: 20000, settled: true, liters: 32500 }]);
    expect(sim.ledger.summary(M)).toMatchObject({ expensePlanned: 20000, expensePaid: 20000, projected: -20000 });
    expect(sim.ledger.needs(M).essential.planned).toBe(20000);
  });
  it('no cartão: aba no mês do abastecimento, despesa no mês da fatura, uma vez só, também na virada do ano', () => {
    // Fecha dia 15 e vence dia 22: a compra de 20/12 vence em janeiro.
    const sim = add(new Sim('2027-01-20'), fill('2026-12-20', 15000, 25000, credit));
    expect([fuelMonth(sim.ledger, '2026-12').total, fuelMonth(sim.ledger, M).total]).toEqual([15000, 0]);
    expect(['2026-12', M, '2027-02'].map((m) => sim.ledger.summary(m).expensePlanned)).toEqual([0, 15000, 0]);
    sim.run((l) => payInvoice(l.invoice('nu', M)!, 15000, '2027-01-20', null, l.today));
    expect(sim.ledger.summary(M)).toMatchObject({ expensePlanned: 15000, expensePaid: 15000 });
    expect(fuelMonth(sim.ledger, '2026-12')).toMatchObject({ total: 15000, liters: 25000 });
    const { drive } = buildReport(sim.ledger, M, 3);
    expect(drive).toMatchObject({ fuel: 15000, onCard: true });
  });
  it('editar e apagar atualizam os totais; trocar a categoria tira os litros', () => {
    const sim = add(new Sim('2027-01-20'), fill('2027-01-03', 20000, 32500), fill('2027-01-07', 10000));
    const [first, second] = sim.ledger.expenses(M);
    sim.run((l) => updateEntry(first, { ...draftFrom(first), amount: 18000, liters: 30000 }, 'one', l)).run((l) => deleteEntry(second, 'one', l));
    expect(fuelMonth(sim.ledger, M)).toMatchObject({ total: 18000, liters: 30000, price: 6000 });
    const item = sim.ledger.expenses(M)[0];
    sim.run((l) => updateEntry(item, { ...draftFrom(item), categoryId: 'exp-transporte' }, 'one', l));
    expect('liters' in sim.db.entries[0]).toBe(false);
    expect(fuelMonth(sim.ledger, M).total).toBe(0);
  });
  it('despesa futura ou não paga não conta como abastecimento feito', () => {
    const f = fuelMonth(add(new Sim('2027-01-20'), fill('2027-01-28', 100, undefined, { settled: false, settledOn: null })).ledger, M);
    expect([f.total, f.items.length, f.planned.length]).toEqual([0, 0, 1]);
  });
  it('lê e mostra litros e preço', () => {
    expect(['', '32', '32,5', '32.457', '1,2,3', '1,2345', 'x'].map(parseLiters)).toEqual([undefined, 32000, 32500, 32457, NaN, NaN, NaN]);
    expect(formatLiters(32500)).toBe('32,5 L');
    expect(formatPrice(pricePerLiter(19167, 32500))).toBe('R$ 5,898/L');
    const { ledger } = add(new Sim('2027-01-20'), fill('2027-01-03', 100));
    expect([0, NaN, 1.5, 1_000_001].map((liters) => Boolean(validateDraft(fill('2027-01-03', 100, liters), ledger).liters))).toEqual([true, true, true, true]);
    expect(validateDraft(fill('2027-01-03', 100, 1_000_000), ledger).liters).toBeUndefined();
  });
  it('sugere a forma de pagamento do último abastecimento, também no início do mês', () => {
    const sim = add(new Sim('2027-01-02'), fill('2026-12-10', 100, undefined, { method: 'debit' }), fill('2026-12-28', 100, undefined, credit));
    expect(lastFill(sim.ledger)).toMatchObject({ method: 'credit', cardId: 'nu' });
    expect(lastFill(new Sim().ledger)).toBeUndefined();
  });
});

describe('sem contar duas vezes', () => {
  it('Uber de 180 com 35 de gasolina e abastecimento de 35 deixam 145, não 110', () => {
    const sim = add(new Sim('2027-01-20'), day('2027-01-02', 18000, 3500), fill('2027-01-02', 3500));
    expect(sim.ledger.summary(M)).toMatchObject({ incomeReceived: 18000, expensePaid: 3500, projected: 14500 });
    expect(fuelMonth(sim.ledger, M)).toMatchObject({ total: 3500, uber: 3500, rest: 0 });
  });
  it('relatório: cada valor aparece uma vez nas entradas e nas despesas, e separado no painel', () => {
    const sim = add(january(), fill('2027-01-03', 20000, 32500), fill('2027-01-07', 10000));
    const r = buildReport(sim.ledger, M, 3);
    expect([r.income, r.expense]).toEqual([55000, 30000]);
    expect(r.drive).toEqual({ gross: 55000, uberFuel: 10500, fuel: 30000, onCard: false });
    expect(r.sources.map((c) => [c.category.id, c.amount])).toEqual([[UBER, 55000]]);
    expect(r.categories.map((c) => [c.category.id, c.amount])).toEqual([[FUEL, 30000]]);
    expect(extraIncome(sim.ledger, M)).toMatchObject({ expenses: 30000, need: 30000, received: 55000 });
    expect(fuelMonth(sim.ledger, M)).toMatchObject({ uber: 10500, rest: 19500 });
  });
  it('Uber acima do abastecido: a diferença fica negativa, sem inventar despesa', () => {
    const sim = add(january(), fill('2027-01-03', 5000));
    expect(fuelMonth(sim.ledger, M).rest).toBe(-5500);
    expect(sim.ledger.summary(M).expensePlanned).toBe(5000);
  });
});

describe('Gui e Tati ao mesmo tempo', () => {
  const both = (sim: Sim, one: Partial<EntryDraft>, two: Partial<EntryDraft>) => {
    const item = [...sim.ledger.incomes(M), ...sim.ledger.expenses(M)][0];
    const change = (over: object) => toChange(sim.db, updateEntry(item, { ...draftFrom(item), ...over }, 'one', sim.ledger), '');
    const [a, b] = [change(one), change(two)];
    return mergeChange(b, lookupIn(applyWrites(sim.db, writesOf(mergeChange(a, lookupIn(sim.db))))));
  };
  it('um muda o bruto e o outro a gasolina: ficam os dois', () => {
    const writes = writesOf(both(add(new Sim('2027-01-20'), day('2027-01-02', 18000, 3500)), { amount: 19000 }, { fuel: 4000 }));
    expect(writes[0].doc).toMatchObject({ amount: 19000, fuel: 4000 });
  });
  it('os dois mudam a gasolina: vira pergunta', () => {
    const { problem } = both(add(new Sim('2027-01-20'), day('2027-01-02', 18000, 3500)), { fuel: 3000 }, { fuel: 4000 });
    expect(problem?.differences[0].fields).toEqual(['fuel']);
  });
  it('um troca a fonte e o outro muda a gasolina: não grava gasolina fora do Uber', () => {
    expect(both(add(new Sim('2027-01-20'), day('2027-01-02', 18000)), { categoryId: 'inc-outras' }, { fuel: 4000 }).problem).toBeDefined();
  });
  it('os dois fazem o primeiro abastecimento sem internet: uma categoria, dois registros', () => {
    const start = new Sim('2027-01-20');
    const make = (amount: number) => { const s = new Sim('2027-01-20'); add(s, fill('2027-01-03', amount)); return s.db; };
    const change = (db: Sim['db']) => toChange(start.db, [...db.categories.map((doc) => ({ type: 'set' as const, collection: 'categories' as const, doc })),
      ...db.entries.map((doc) => ({ type: 'set' as const, collection: 'entries' as const, doc }))], '');
    let db = start.db;
    for (const c of [change(make(100)), change(make(200))]) db = applyWrites(db, writesOf(mergeChange(c, lookupIn(db))));
    expect([db.categories.length, db.entries.length]).toEqual([1, 2]);
  });
  it('desfazer o primeiro abastecimento o retira, e o próximo funciona', () => {
    const start = new Sim('2027-01-20');
    const next = add(new Sim('2027-01-20'), fill('2027-01-03', 100));
    const change = toChange(start.db, [{ type: 'set', collection: 'categories', doc: next.db.categories[0] }, { type: 'set', collection: 'entries', doc: next.db.entries[0] }], '');
    next.db = applyWrites(next.db, writesOf(mergeChange(invert(change), lookupIn(next.db))));
    expect(next.db.entries).toEqual([]);
    add(next, fill('2027-01-04', 200));
    expect(fuelMonth(next.ledger, M).total).toBe(200);
  });
});

it('formato: gasolina só no Uber e litros só em abastecimento', () => {
  const sim = add(january(), fill('2027-01-03', 20000, 32500));
  const [u, g] = [sim.ledger.db.entries.find((e) => e.fuel)!, sim.ledger.db.entries.find((e) => e.liters)!];
  const bad = (doc: object) => invalidField('entries', doc as Doc);
  expect([bad(u), bad(g)]).toEqual([null, null]);
  expect([bad({ ...u, categoryId: 'inc-extra' }), bad({ ...u, fuel: 0 }), bad({ ...g, fuel: 1 })]).toEqual(['fuel', 'fuel', 'fuel']);
  expect([bad({ ...g, categoryId: 'exp-mercado' }), bad({ ...g, liters: 1.5 }), bad({ ...u, liters: 1 })]).toEqual(['liters', 'liters', 'liters']);
});

it('backup e planilha levam gasolina e litros', () => {
  const sim = add(january(), fill('2027-01-03', 20000, 32500));
  expect(parseBackup(exportBackup(sim.db))).toEqual(sim.db);
  const csv = exportCsv(sim.ledger, [M]);
  expect(csv).toContain('"Gasolina do dia";"Litros"');
  expect(csv).toMatch(/"Uber";"180,00".*"35,00";""/);
  expect(csv).toMatch(/"Gasolina";"200,00".*"";"32,5"/);
});
