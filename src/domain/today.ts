import { addDays, addMonths, dayLabel, dayOf, daysBetween, daysInMonth, monthOf, monthRange, monthsBetween, type ISODate } from './dates';
import { extraIncome } from './extra';
import type { Bill, Ledger, MonthSummary } from './ledger';
import { formatMoney, formatPercent, sumBy, type Cents } from './money';
import type { Occurrence, PersonId } from './types';

/**
 * Tudo aqui é leitura do Ledger, sempre no mês atual. As contas vêm de `bills`, onde a compra no
 * cartão só existe dentro da fatura: nada aparece ou é somado duas vezes.
 */

export interface Agenda {
  /** Vencidas e não pagas, de qualquer mês, da mais antiga para a mais nova. */
  late: Bill[];
  /** Pendentes primeiro; as pagas continuam visíveis no dia. */
  today: Bill[];
  tomorrow: Bill[];
  /** Atrasado mais o que vence hoje. */
  due: Cents;
  /** Parte atrasada que pertence a meses anteriores e fica fora da conta do mês. */
  lateBefore: Cents;
}

export const pendingOf = (bills: Bill[]): Cents => sumBy(bills, (b) => b.pending);

export function agenda(ledger: Ledger): Agenda {
  const { today } = ledger;
  const before = ledger.overdueBefore(monthOf(today));
  const late = [...before, ...ledger.bills(monthOf(today)).filter((b) => b.pending > 0 && b.date < today)];
  // Amanhã pode ser do mês seguinte.
  const on = (date: ISODate) => ledger.bills(monthOf(date)).filter((b) => b.date === date)
    .sort((a, b) => Number(a.pending === 0) - Number(b.pending === 0));
  const now = on(today);
  return { late, today: now, tomorrow: on(addDays(today, 1)), due: pendingOf(late) + pendingOf(now), lateBefore: pendingOf(before) };
}

/** Guardado do dinheiro deste mês, menos o que foi retirado de metas dentro dele. */
const savedIn = (ledger: Ledger, person?: PersonId): Cents => {
  const month = monthOf(ledger.today);
  return sumBy(ledger.db.contributions, (c) => (
    (person === undefined || c.person === person) && (c.amount > 0 ? c.month === month : monthOf(c.date) === month) ? c.amount : 0));
};

export interface Health extends MonthSummary {
  /** Negativo quando saiu mais das metas do que entrou: o dinheiro voltou a ficar disponível. */
  saved: Cents;
  /**
   * Do que já entrou, quanto sobra depois de todas as contas do mês e do que foi guardado em metas.
   * Negativo = ainda precisa entrar esse valor. Não é saldo de banco.
   */
  free: Cents;
}

export function health(ledger: Ledger): Health {
  const s = ledger.summary(monthOf(ledger.today));
  const saved = savedIn(ledger);
  return { ...s, saved, free: s.realized - s.expensePending - saved };
}

/** Até onde a lista de entradas enxerga, para frente e para trás. */
const AHEAD = 15;
const BEHIND = 30;

export interface Incoming {
  /** Passaram da data nos últimos 30 dias e não foram recebidas. */
  late: Occurrence[];
  /** De hoje até 15 dias, neste mês. As de hoje continuam visíveis depois de recebidas. */
  month: Occurrence[];
  /** No mesmo prazo, mas já no mês seguinte: não entram na conta deste mês. */
  following: Occurrence[];
  /** Previstas para este mês depois do prazo da lista. */
  later: Cents;
}

export function incoming(ledger: Ledger): Incoming {
  const { today } = ledger;
  const current = monthOf(today);
  const [start, end] = [addDays(today, -BEHIND), addDays(today, AHEAD)];
  const all = monthRange(monthOf(start), monthsBetween(monthOf(start), monthOf(end)) + 1).flatMap((m) => ledger.incomes(m));
  const ahead = all.filter((o) => o.date >= today && o.date <= end && (!o.settled || o.date === today));
  return {
    late: all.filter((o) => !o.settled && o.date >= start && o.date < today),
    month: ahead.filter((o) => o.month === current),
    following: ahead.filter((o) => o.month !== current),
    later: sumBy(ledger.incomes(current), (o) => (!o.settled && o.date > end ? o.amount : 0)),
  };
}

export interface PersonMonth {
  income: Cents;
  expense: Cents;
  /** Ainda a pagar neste mês. */
  pending: Cents;
  saved: Cents;
}

/** Pelo responsável de cada lançamento. Na fatura, vale o de cada compra, não o dono do cartão. */
export function people(ledger: Ledger): Record<PersonId, PersonMonth> {
  const month = monthOf(ledger.today);
  const totals = ledger.personTotals(month);
  const pending = { gui: 0, tati: 0 };
  for (const bill of ledger.bills(month)) {
    if (bill.pending === 0) continue;
    const items = bill.type === 'invoice' ? bill.invoice.items : [bill.occurrence];
    // Fatura paga em parte: o que falta é repartido na proporção das compras.
    const gui = Math.round(bill.pending * (sumBy(items, (o) => (o.person === 'gui' ? o.amount : 0)) / bill.amount));
    pending.gui += gui;
    pending.tati += bill.pending - gui;
  }
  const of = (id: PersonId): PersonMonth => ({
    ...totals[id], pending: pending[id],
    saved: savedIn(ledger, id),
  });
  return { gui: of('gui'), tati: of('tati') };
}

export interface Alert {
  id: 'negative' | 'invoice' | 'busy' | 'bills' | 'commitment' | 'extra';
  title: string;
  detail: string;
  action: string;
  href: string;
}

const SOON = 5;
const BUSY_WITHIN = 10;
const BUSY_COUNT = 3;
const HIGH_COMMITMENT = 0.85;
const BEHIND_PACE = 0.2;
const MAX_ALERTS = 3;

/** Só o que a agenda ainda não mostra, do mais importante ao menos importante. */
export function alerts(ledger: Ledger): Alert[] {
  const { today } = ledger;
  const month = monthOf(today);
  const s = ledger.summary(month);
  const list: Alert[] = [];
  const calendar = (date: ISODate) => `#/planejamento/calendario/${date}`;

  if (s.projected < 0) {
    list.push({ id: 'negative', title: `Faltam ${formatMoney(-s.projected)} para fechar o mês`, detail: 'As saídas previstas passam das entradas.', action: 'Ver opções', href: '#/planejamento' });
  }

  // De depois de amanhã em diante: hoje e amanhã já estão na agenda.
  const ahead = (days: number): Bill[] => {
    const [from, to] = [addDays(today, 2), addDays(today, days)];
    return [...new Set([month, addMonths(month, 1)])].flatMap((m) => ledger.bills(m))
      .filter((b) => b.pending > 0 && b.date >= from && b.date <= to);
  };
  const days = new Map<ISODate, Bill[]>();
  for (const b of ahead(BUSY_WITHIN)) days.set(b.date, [...(days.get(b.date) ?? []), b]);
  const busy = [...days].filter(([, bills]) => bills.length >= BUSY_COUNT)
    .sort(([, a], [, b]) => pendingOf(b) - pendingOf(a))[0];

  // O dia cheio já conta as próprias contas; elas não viram outro aviso.
  const soon = ahead(SOON).filter((b) => b.date !== busy?.[0]);
  const invoices = soon.filter((b) => b.type === 'invoice');
  const others = soon.filter((b) => b.type === 'expense');
  const until = (bills: Bill[]) => dayLabel(bills[bills.length - 1].date);
  const wait = (date: ISODate) => `vence em ${daysBetween(today, date)} dias`;
  if (invoices.length) {
    const [first] = invoices;
    const one = invoices.length === 1;
    list.push({
      id: 'invoice', title: one ? `Fatura ${first.invoice.card.name} ${wait(first.date)}` : `${invoices.length} faturas vencem até ${until(invoices)}`,
      detail: formatMoney(pendingOf(invoices)), action: one ? 'Ver fatura' : 'Ver cartões',
      href: one ? `#/cartoes/${first.invoice.card.id}/${first.invoice.month}` : '#/cartoes',
    });
  }
  if (busy) {
    const [date, bills] = busy;
    const card = bills.find((b) => b.type === 'invoice');
    list.push({
      id: 'busy', title: `${bills.length} contas vencem no dia ${dayOf(date)}`,
      detail: `${formatMoney(pendingOf(bills))} no mesmo dia${card ? `, com a fatura ${card.invoice.card.name}` : ''}`, action: 'Ver dia', href: calendar(date),
    });
  }
  if (others.length) {
    const [first] = others;
    list.push({
      id: 'bills', title: others.length === 1 ? `${first.occurrence.description} ${wait(first.date)}` : `${others.length} contas vencem até ${until(others)}`,
      detail: formatMoney(pendingOf(others)), action: 'Ver dia', href: calendar(first.date),
    });
  }
  if (s.projected >= 0 && s.commitment !== null && s.commitment >= HIGH_COMMITMENT) {
    list.push({ id: 'commitment', title: `${formatPercent(s.commitment)} das entradas já têm destino`, detail: s.projected ? `Sobram ${formatMoney(s.projected)} no mês.` : 'Não sobra nada no mês.', action: 'Ajustar', href: '#/planejamento' });
  }
  const extra = extraIncome(ledger, month);
  const elapsed = dayOf(today) / daysInMonth(month);
  if (extra.missing > 0 && extra.received / extra.target < elapsed - BEHIND_PACE) {
    list.push({ id: 'extra', title: 'Renda extra abaixo do ritmo', detail: `${formatMoney(extra.received)} de ${formatMoney(extra.target)}`, action: 'Ver metas', href: '#/planejamento/renda' });
  }
  return list.slice(0, MAX_ALERTS);
}
