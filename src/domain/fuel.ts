import { addMonths, monthOf, type Month } from './dates';
import { uberTotals } from './extra';
import { Ledger } from './ledger';
import { applyWrites } from './merge';
import { sumBy, type Cents } from './money';
import { FUEL, FUEL_CATEGORY } from './seed';
import type { Occurrence, Op } from './types';

/**
 * Abastecimento é uma despesa comum na categoria Gasolina: é o único registro que tira dinheiro do
 * saldo. A gasolina informada em um dia de Uber só reparte esse gasto, sem virar outra despesa.
 */

/** Cria ou reativa a categoria quando for preciso. As operações vão na mesma gravação do abastecimento. */
export function withFuelCategory(ledger: Ledger): { ops: Op[]; ledger: Ledger } {
  const found = ledger.category(FUEL);
  if (found?.active) return { ops: [], ledger };
  const doc = found ? { ...found, active: true } : FUEL_CATEGORY;
  const db = applyWrites(ledger.db, [{ collection: 'categories', id: FUEL, doc }]);
  return { ops: [{ type: 'set', collection: 'categories', doc }], ledger: new Ledger(db, ledger.today) };
}

/** Uma fatura vence até três meses depois da compra. */
const INVOICE_REACH = 3;

/** Abastecimentos pela data em que aconteceram, mesmo que a fatura do cartão pese em outro mês. */
const filledIn = (ledger: Ledger, month: Month): Occurrence[] =>
  Array.from({ length: INVOICE_REACH + 1 }, (_, n) => ledger.expenses(addMonths(month, n))).flat()
    .filter((o) => o.categoryId === FUEL && monthOf(o.date) === month)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

export interface FuelMonth {
  /** Já feitos, do mais novo para o mais antigo. */
  items: Occurrence[];
  /** Cadastrados como despesa futura ou ainda não paga: fora dos totais. */
  planned: Occurrence[];
  total: Cents;
  average: Cents | null;
  /** Mililitros, só dos abastecimentos que informaram. */
  liters: number;
  /** Milésimos de real por litro, na mesma base. */
  price: number | null;
  /** Gasolina informada nos dias de Uber do mês. */
  uber: Cents;
  /** Abastecido menos o que foi para o Uber. Negativo quando parte do tanque veio do mês anterior. */
  rest: Cents;
}

export function fuelMonth(ledger: Ledger, month: Month): FuelMonth {
  const all = filledIn(ledger, month);
  const done = (o: Occurrence) => o.settled || (o.cardId !== null && o.date <= ledger.today);
  const items = all.filter(done);
  const total = sumBy(items, (o) => o.amount);
  const measured = items.filter((o) => o.liters);
  const liters = sumBy(measured, (o) => o.liters!);
  const uber = uberTotals(ledger, month).costs;
  return {
    items, planned: all.filter((o) => !done(o)), total,
    average: items.length ? Math.round(total / items.length) : null,
    liters, price: liters ? pricePerLiter(sumBy(measured, (o) => o.amount), liters) : null,
    uber, rest: total - uber,
  };
}

/** Postos usam três casas: o resultado vem em milésimos de real. */
export const pricePerLiter = (amount: Cents, liters: number): number => Math.round((amount * 10_000) / liters);

export const formatPrice = (thousandths: number): string =>
  `R$ ${(thousandths / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 3 })}/L`;

export const formatLiters = (liters: number): string => `${litersInput(liters)} L`;

export const litersInput = (liters: number): string =>
  (liters / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3, useGrouping: false });

/** Lê "32", "32,5" ou "32.457". Vazio é undefined; o que não dá para entender é NaN, para virar aviso. */
export function parseLiters(input: string): number | undefined {
  const raw = input.trim();
  if (!raw) return undefined;
  return /^\d+([.,]\d{1,3})?$/.test(raw) ? Math.round(Number(raw.replace(',', '.')) * 1000) : NaN;
}

/** O último abastecimento, para sugerir a mesma forma de pagamento. */
export const lastFill = (ledger: Ledger): Occurrence | undefined =>
  Array.from({ length: INVOICE_REACH }, (_, n) => addMonths(monthOf(ledger.today), -n))
    .flatMap((m) => fuelMonth(ledger, m).items)[0];
