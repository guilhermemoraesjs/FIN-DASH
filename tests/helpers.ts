import type { EntryDraft } from '../src/domain/commands';
import { Ledger } from '../src/domain/ledger';
import { applyOps } from '../src/data/store';
import { emptyDatabase, type Card, type Database, type Op } from '../src/domain/types';

export const TODAY = '2026-07-10';

export const card: Card = {
  id: 'nu', name: 'Nubank', institution: 'Nubank', limit: 500000,
  closingDay: 15, dueDay: 22, person: 'gui', active: true, color: 'purple',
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
