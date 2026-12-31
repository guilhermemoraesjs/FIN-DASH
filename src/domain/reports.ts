import { addMonths, monthRange, type Month } from './dates';
import { uberTotals } from './extra';
import { fuelMonth } from './fuel';
import type { Ledger, MonthSummary, NeedTotal } from './ledger';
import type { Cents } from './money';
import { normalize } from './text';
import type { Category, Need, Occurrence, PersonId } from './types';

export interface MonthRow extends MonthSummary {
  fixed: Cents;
  variable: Cents;
  card: Cents;
  needs: Record<Need, NeedTotal>;
  people: Record<PersonId, { income: Cents; expense: Cents }>;
  drive: Drive;
}

/** Leitura à parte: o bruto já está nas entradas, e os abastecimentos, nas despesas. */
export interface Drive {
  gross: Cents;
  /** Gasolina atribuída aos dias de Uber; não é outra despesa. */
  uberFuel: Cents;
  /** Abastecimentos, pela data de cada um. */
  fuel: Cents;
  /** Parte deles no cartão, que pesa no mês da fatura. */
  onCard: boolean;
}

export interface CategoryTotal {
  category: Category;
  amount: Cents;
  share: number;
}

export interface Report {
  rows: MonthRow[];
  income: Cents;
  expense: Cents;
  categories: CategoryTotal[];
  /** Entradas por fonte, inclusive as de nome livre. */
  sources: CategoryTotal[];
  /** Despesas somadas pelo nome, sem diferenciar acentos e maiúsculas. */
  names: { id: string; name: string; amount: Cents }[];
  needs: Record<Need, NeedTotal>;
  tags: { tag: string; amount: Cents }[];
  cards: { id: string; name: string; color: string; amount: Cents }[];
  people: Record<PersonId, { income: Cents; expense: Cents; categories: CategoryTotal[] }>;
  drive: Drive;
}

const UNKNOWN = (id: string): Category => ({
  id, kind: 'expense', name: 'Sem categoria', icon: 'dots', adjustable: false, active: false,
});

export function totalsByCategory(items: Occurrence[], ledger: Ledger): CategoryTotal[] {
  const totals = new Map<string, Cents>();
  for (const o of items) totals.set(o.categoryId, (totals.get(o.categoryId) ?? 0) + o.amount);
  const sum = [...totals.values()].reduce((a, b) => a + b, 0);
  return [...totals]
    .map(([id, amount]) => ({ category: ledger.category(id) ?? UNKNOWN(id), amount, share: amount / sum }))
    .sort((a, b) => b.amount - a.amount);
}

export function monthRow(ledger: Ledger, month: Month): MonthRow {
  let fixed = 0;
  let variable = 0;
  let card = 0;
  for (const o of ledger.expenses(month)) {
    if (o.nature === 'fixed') fixed += o.amount;
    else variable += o.amount;
    if (o.cardId) card += o.amount;
  }
  const { gross, costs } = uberTotals(ledger, month);
  const { total, items } = fuelMonth(ledger, month);
  const drive = { gross, uberFuel: costs, fuel: total, onCard: items.some((o) => o.cardId !== null) };
  return { ...ledger.summary(month), drive, fixed, variable, card, needs: ledger.needs(month), people: ledger.personTotals(month) };
}

/** `count` meses terminando em `end`. */
export function buildReport(ledger: Ledger, end: Month, count: number): Report {
  const months = monthRange(addMonths(end, 1 - count), count);
  const rows = months.map((m) => monthRow(ledger, m));
  const expenses = months.flatMap((m) => ledger.expenses(m));
  const tags = new Map<string, Cents>();
  for (const o of expenses) if (o.tag) tags.set(o.tag, (tags.get(o.tag) ?? 0) + o.amount);
  const names = new Map<string, { id: string; name: string; amount: Cents }>();
  for (const o of expenses) {
    const id = normalize(o.description);
    names.set(id, { id, name: o.description, amount: (names.get(id)?.amount ?? 0) + o.amount });
  }
  const need = (id: Need): NeedTotal => ({
    planned: rows.reduce((t, r) => t + r.needs[id].planned, 0),
    paid: rows.reduce((t, r) => t + r.needs[id].paid, 0),
    pending: rows.reduce((t, r) => t + r.needs[id].pending, 0),
  });
  const person = (id: PersonId) => ({
    income: rows.reduce((t, r) => t + r.people[id].income, 0),
    expense: rows.reduce((t, r) => t + r.people[id].expense, 0),
    categories: totalsByCategory(expenses.filter((o) => o.person === id), ledger),
  });
  return {
    rows,
    income: rows.reduce((t, r) => t + r.incomePlanned, 0),
    expense: rows.reduce((t, r) => t + r.expensePlanned, 0),
    categories: totalsByCategory(expenses, ledger),
    sources: totalsByCategory(months.flatMap((m) => ledger.incomes(m)), ledger),
    names: [...names.values()].sort((a, b) => b.amount - a.amount),
    needs: { essential: need('essential'), other: need('other') },
    tags: [...tags].map(([tag, amount]) => ({ tag, amount })).sort((a, b) => b.amount - a.amount),
    cards: ledger.db.cards
      .map((c) => ({
        id: c.id, name: c.name, color: c.color,
        amount: expenses.filter((o) => o.cardId === c.id).reduce((t, o) => t + o.amount, 0),
      }))
      .filter((c) => c.amount > 0)
      .sort((a, b) => b.amount - a.amount),
    people: { gui: person('gui'), tati: person('tati') },
    drive: {
      gross: rows.reduce((t, r) => t + r.drive.gross, 0),
      uberFuel: rows.reduce((t, r) => t + r.drive.uberFuel, 0),
      fuel: rows.reduce((t, r) => t + r.drive.fuel, 0),
      onCard: rows.some((r) => r.drive.onCard),
    },
  };
}

export interface Adjustment {
  category: Category;
  amount: Cents;
  /** Média dos 3 meses anteriores que tiveram algum gasto registrado; null sem histórico. */
  average: Cents | null;
  items: Occurrence[];
}

/** Despesas ajustáveis do mês que ainda não foram pagas, da maior para a menor. */
export function findAdjustments(ledger: Ledger, month: Month): Adjustment[] {
  const history = [1, 2, 3]
    .map((n) => ledger.expenses(addMonths(month, -n)))
    .filter((items) => items.length > 0);
  // Parcela já contratada e fatura já fechada não têm mais como diminuir.
  const locked = (o: Occurrence) =>
    o.settled || o.installment !== null ||
    (o.cardId !== null && ledger.today >= (ledger.invoice(o.cardId, month)?.closing ?? ''));
  const open = ledger.expenses(month).filter(
    (o) => !locked(o) && ledger.category(o.categoryId)?.adjustable);
  return totalsByCategory(open, ledger).map(({ category, amount }) => ({
    category,
    amount,
    average: history.length
      ? Math.round(history.flat().filter((o) => o.categoryId === category.id)
        .reduce((t, o) => t + o.amount, 0) / history.length)
      : null,
    items: open.filter((o) => o.categoryId === category.id).sort((a, b) => b.amount - a.amount),
  }));
}
