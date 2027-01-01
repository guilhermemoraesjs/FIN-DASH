import {
  changeCycle, contribute, createEntry, deleteEntry, draftFrom, payInvoice, setSettled, updateEntry, type EntryDraft,
} from '../src/domain/commands';
import { Ledger } from '../src/domain/ledger';
import { withFuelCategory } from '../src/domain/fuel';
import { FUEL } from '../src/domain/seed';
import { applyOps } from '../src/data/store';
import { emptyDatabase, type Card, type Database, type Goal, type Op, type Purchase } from '../src/domain/types';

export const TODAY = '2026-07-10';

export const card: Card = {
  id: 'nu', name: 'Nubank', institution: 'Nubank', limit: 500000,
  closingDay: 15, dueDay: 22, person: 'gui', active: true, color: 'purple',
};

export const goal: Goal = {
  id: 'g', name: 'Reserva', type: 'reserve', target: 1000000, initial: 5000, deadline: null, archived: false, createdAt: '',
};

export const expense = (over: Partial<EntryDraft> = {}): EntryDraft => ({
  kind: 'expense', description: 'Mercado', amount: 10000, person: 'gui', categoryId: 'exp-mercado',
  notes: '', tag: '', nature: 'variable', method: 'pix', accountId: null, cardId: null,
  date: '2026-07-10', invoiceMonth: null, settled: false, settledOn: null, repeat: 'none',
  intervalMonths: 1, endMonth: null, installments: 2, firstInstallment: 1, amountMode: 'total', ...over,
});

export const income = (over: Partial<EntryDraft> = {}): EntryDraft => expense({
  kind: 'income', description: 'Salário', amount: 500000, categoryId: 'inc-salario-gui',
  nature: null, method: null, ...over,
});

export const purchase = (over: Partial<Purchase> = {}): Purchase => ({
  id: 'item', name: 'Liquidificador', category: 'home', month: '2026-07', person: null, amount: null, notes: '',
  bought: false, boughtOn: null, expenseId: null, createdAt: '', ...over,
});

/** Banco em memória com a mesma semântica das lojas reais. */
export class Sim {
  db: Database;
  constructor(public today = TODAY, base: Partial<Database> = {}) {
    this.db = { ...emptyDatabase(), cards: [card], ...base };
  }
  get ledger() {
    return new Ledger(this.db, this.today);
  }
  run(action: (ledger: Ledger) => Op[]) {
    this.db = applyOps(this.db, action(this.ledger));
    return this;
  }
}

/** Um registro de cada tipo e cada estado possível. */
export function fullDatabase(): Database {
  const sim = new Sim('2026-07-10', {
    cards: [changeCycle(card, 20, 27, '2026-07-10')],
    accounts: [{ id: 'c', name: 'Conta "Ção"\n😀', institution: '', type: 'cash', person: 'tati', active: true }],
    categories: [{ id: 'k', kind: 'expense', name: 'Pets', icon: 'dots', adjustable: true, active: true },
      { id: 'f', kind: 'income', name: 'Freelance', icon: 'coins', adjustable: false, active: true, extra: true }],
    goals: [goal],
    plans: [{ id: '2026-07', goal: 90000, split: 'percent', uber: 60, shifts: null, uberDays: 10, shiftCount: 2, shiftValue: 35000 }],
    purchases: [
      purchase({ id: 'toalhas', name: 'Toalhas "Ção"\n😀', category: 'home', person: 'tati', amount: 12990, notes: '"a";\n😀' }),
      purchase({ id: 'presente', category: 'gifts', bought: true, boughtOn: '2026-07-09', expenseId: 'compra-presente' }),
    ],
  });
  const credit = { method: 'credit', cardId: 'nu' } as const;
  sim.run((l) => createEntry(income({ settled: true, settledOn: '2026-07-10', accountId: 'c' }), l));
  sim.run((l) => createEntry(expense({ ...credit, repeat: 'installments', installments: 3, notes: '"a";\n😀', tag: 'Férias' }), l));
  sim.run((l) => createEntry(expense({ repeat: 'recurring', categoryId: 'k', description: 'Ração' }), l));
  const item = (month: string) => sim.ledger.expenses(month).find((o) => o.description === 'Ração')!;
  sim.run(() => setSettled(item('2026-07'), true, '2026-07-10'));
  sim.run((l) => deleteEntry(item('2026-09'), 'one', l));
  sim.run((l) => updateEntry(item('2026-10'), { ...draftFrom(item('2026-10')), amount: 12000 }, 'following', l));
  sim.run((l) => payInvoice(l.invoice('nu', '2026-07')!, 1000, '2026-07-10', 'c', l.today));
  sim.run((l) => contribute(goal, { amount: 500, date: '2026-07-10', month: '2026-07', person: 'gui' }, l));
  sim.run((l) => contribute(goal, { amount: -200, date: '2026-07-10', month: null, person: 'tati' }, l));
  sim.run((l) => createEntry(income({ categoryId: 'inc-uber', description: 'Uber', amount: 20000, costs: 4500 }), l));
  sim.run((l) => createEntry(expense({ need: 'other', description: 'Cinema' }), l));
  sim.run((l) => createEntry(income({ categoryId: 'inc-uber', description: 'Uber', amount: 18000, fuel: 3500 }), l));
  sim.run((l) => {
    const next = withFuelCategory(l);
    return [...next.ops, ...createEntry(expense({ ...credit, categoryId: FUEL, description: 'Gasolina', liters: 32500 }), next.ledger)];
  });
  // Arquivado depois de usado: o histórico continua válido.
  return { ...sim.db, accounts: sim.db.accounts.map((a) => ({ ...a, active: false })) };
}
