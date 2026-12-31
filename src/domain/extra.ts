import { dateIn, daysInMonth, monthOf, type ISODate, type Month } from './dates';
import type { Ledger } from './ledger';
import { sumBy, type Cents } from './money';
import { emptyPlan, FIRST_SHIFT_VALUE, isExtra, SHIFT, UBER } from './seed';
import type { MonthPlan, Occurrence } from './types';

interface Activity {
  items: Occurrence[];
  target: Cents;
  /** O que já entrou. No Uber, o valor bruto. */
  received: Cents;
  missing: Cents;
}

export interface UberMonth extends Activity, UberTotals {
  daysPlanned: number;
  daysWorked: number;
  /** Planejados que ainda não foram trabalhados. */
  daysLeft: number;
  /** Dias que o calendário ainda permite. */
  calendarLeft: number;
  /** Quanto ganhar em cada dia restante; null quando não há dia ou nada falta. */
  daily: Cents | null;
}

export interface ShiftMonth extends Activity {
  value: Cents;
  planned: number;
  /** Quantos plantões, no valor padrão, atingem a meta. */
  needed: number;
  done: number;
  /** Já trabalhados, com o dinheiro ainda a receber. */
  awaiting: Cents;
  /** Quantos ainda é preciso fazer. */
  missingShifts: number;
}

export interface ExtraMonth {
  plan: MonthPlan;
  essential: Cents;
  other: Cents;
  expenses: Cents;
  predictable: Cents;
  salaries: { gui: Cents; tati: Cents; others: Cents };
  /** Despesas menos receitas previsíveis; negativo = sobra sem renda extra. */
  difference: Cents;
  need: Cents;
  /** A maior entre a necessidade e a meta voluntária. */
  target: Cents;
  received: Cents;
  /** Registrada, mas ainda não recebida. */
  expected: Cents;
  missing: Cents;
  uber: UberMonth;
  shifts: ShiftMonth;
  /** Recebido em outras fontes de renda extra. */
  otherReceived: Cents;
  /** Quanto falta para as metas das atividades cobrirem o total; 0 = cobrem. */
  gap: Cents;
}

export const planOf = (ledger: Ledger, month: Month): MonthPlan =>
  ledger.db.plans.find((p) => p.id === month) ?? emptyPlan(month);

/** O valor padrão continua valendo nos meses seguintes; as metas, não. */
export function shiftValue(ledger: Ledger, month: Month): Cents {
  const last = ledger.db.plans
    .filter((p) => p.id <= month && p.shiftValue !== null)
    .reduce<MonthPlan | null>((best, p) => (best && best.id > p.id ? best : p), null);
  return last?.shiftValue ?? FIRST_SHIFT_VALUE;
}

/** Metas de cada atividade, em centavos. Em porcentagem, acompanham o total quando ele muda. */
export function targetsOf(plan: MonthPlan, total: Cents, value: Cents): { uber: Cents; shifts: Cents } {
  const percent = plan.split === 'percent';
  const uber = percent ? Math.round((total * (plan.uber ?? 0)) / 100) : plan.uber ?? 0;
  if (plan.shifts === null) return { uber, shifts: plan.shiftCount * value };
  if (!percent) return { uber, shifts: plan.shifts };
  // Juntas em 100%, as duas somam o total exato, sem perder centavo.
  return { uber, shifts: (plan.uber ?? 0) + plan.shifts === 100 ? total - uber : Math.round((total * plan.shifts) / 100) };
}

/**
 * Quanto é preciso ganhar além das receitas previsíveis. Cada ganho é uma entrada comum: as
 * atividades e o total leem os mesmos lançamentos, então nada é somado duas vezes.
 */
export function extraIncome(ledger: Ledger, month: Month): ExtraMonth {
  const plan = planOf(ledger, month);
  const { essential, other } = ledger.needs(month);
  const incomes = ledger.incomes(month);
  const extra = incomes.filter((o) => isExtra(ledger.category(o.categoryId)));
  const fixed = incomes.filter((o) => !extra.includes(o));
  const sum = (items: Occurrence[], source?: string) =>
    sumBy(items, (o) => (source === undefined || o.categoryId === source ? o.amount : 0));

  const expenses = essential.planned + other.planned;
  const predictable = sum(fixed);
  const gui = sum(fixed, 'inc-salario-gui');
  const tati = sum(fixed, 'inc-salario-tati');
  const difference = expenses - predictable;
  const need = Math.max(0, difference);
  const target = Math.max(need, plan.goal);
  const settled = extra.filter((o) => o.settled);
  const received = sum(settled);

  const value = shiftValue(ledger, month);
  const targets = targetsOf(plan, target, value);
  const uber = uberMonth(ledger, month, targets.uber, plan.uberDays);
  const shifts = shiftMonth(ledger, extra, targets.shifts, plan.shiftCount, value);
  return {
    plan, essential: essential.planned, other: other.planned, expenses, predictable,
    salaries: { gui, tati, others: predictable - gui - tati },
    difference, need, target, received,
    expected: sum(extra) - received,
    missing: Math.max(0, target - received),
    uber, shifts,
    otherReceived: received - uber.received - shifts.received,
    gap: Math.max(0, target - uber.target - shifts.target),
  };
}

function activity(items: Occurrence[], target: Cents): Activity {
  const received = sumBy(items, (o) => (o.settled ? o.amount : 0));
  return { items, target, received, missing: Math.max(0, target - received) };
}

export interface UberTotals {
  items: Occurrence[];
  /** Dos ganhos já recebidos. A gasolina só serve para o líquido: quem é despesa é o abastecimento. */
  gross: Cents;
  costs: Cents;
  net: Cents;
  worked: Set<ISODate>;
  /** Por dia trabalhado, antes e depois da gasolina. */
  average: Cents | null;
  netAverage: Cents | null;
}

export function uberTotals(ledger: Ledger, month: Month): UberTotals {
  const items = ledger.incomes(month).filter((o) => o.categoryId === UBER);
  const earned = items.filter((o) => o.settled);
  // Nos registros antigos com `costs`, o valor gravado já é o líquido.
  const gross = sumBy(earned, (o) => o.amount + (o.costs ?? 0));
  const costs = sumBy(earned, (o) => (o.costs ?? 0) + (o.fuel ?? 0));
  const worked = new Set(earned.map((o) => o.date));
  const perDay = (value: Cents) => (worked.size ? Math.round(value / worked.size) : null);
  return { items, gross, costs, net: gross - costs, worked, average: perDay(gross), netAverage: perDay(gross - costs) };
}

function uberMonth(ledger: Ledger, month: Month, target: Cents, daysPlanned: number): UberMonth {
  const totals = uberTotals(ledger, month);
  const { worked } = totals;
  const base = activity(totals.items, target);
  const { today } = ledger;
  const calendar = Array.from({ length: daysInMonth(month) }, (_, i) => dateIn(month, i + 1));
  const calendarLeft = monthOf(today) > month ? 0 : calendar.filter((d) => d >= today && !worked.has(d)).length;
  const daysLeft = Math.max(0, daysPlanned - worked.size);
  return {
    ...totals, ...base, daysPlanned, daysWorked: worked.size, daysLeft, calendarLeft,
    daily: base.missing && daysLeft && calendarLeft ? Math.ceil(base.missing / daysLeft) : null,
  };
}

function shiftMonth(ledger: Ledger, extra: Occurrence[], target: Cents, planned: number, value: Cents): ShiftMonth {
  const base = activity(extra.filter((o) => o.categoryId === SHIFT), target);
  const done = base.items.filter((o) => o.settled || o.date <= ledger.today);
  const awaiting = sumBy(done, (o) => (o.settled ? 0 : o.amount));
  return {
    ...base, value, planned, awaiting,
    needed: Math.ceil(target / value),
    done: done.length,
    missingShifts: Math.ceil(Math.max(0, base.missing - awaiting) / value),
  };
}
