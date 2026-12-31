import { invoiceDates, openInvoiceMonth } from './cards';
import { addMonths, dateIn, monthOf, monthsBetween, type ISODate, type Month } from './dates';
import { sumBy, type Cents } from './money';
import { DEFAULT_CATEGORIES } from './seed';
import { normalize } from './text';
import type {
  Account, Card, Category, Database, Entry, EntryKind, Goal, InvoicePayment, Need, Occurrence, PersonId, Revision, Series,
} from './types';

export const occurrenceId = (seriesId: string, index: number) => `${seriesId}__${index}`;

export const revisionAt = (series: Series, index: number): Revision =>
  series.revisions.reduce((best, rev) => (rev.from <= index && rev.from >= best.from ? rev : best),
    series.revisions[0]);

export type InvoiceStatus = 'empty' | 'future' | 'open' | 'closed' | 'overdue' | 'paid';

export interface Invoice {
  card: Card;
  month: Month;
  items: Occurrence[];
  total: Cents;
  /** Parte do total já quitada (nunca maior que o total). */
  paid: Cents;
  pending: Cents;
  /** Pago além do total, ex.: compra removida depois do pagamento. */
  credit: Cents;
  payments: InvoicePayment[];
  closing: ISODate;
  due: ISODate;
  status: InvoiceStatus;
}

export interface NeedTotal {
  planned: Cents;
  paid: Cents;
  pending: Cents;
}

export interface MonthSummary {
  month: Month;
  incomePlanned: Cents;
  incomeReceived: Cents;
  incomePending: Cents;
  expensePlanned: Cents;
  expensePaid: Cents;
  expensePending: Cents;
  /** Tudo que se espera receber menos tudo que se deve pagar. */
  projected: Cents;
  /** Só o que de fato entrou menos o que de fato saiu. */
  realized: Cents;
  /** Quanto falta para cobrir o mês; 0 quando positivo. */
  shortfall: Cents;
  /** Excedente já direcionado a metas. */
  allocated: Cents;
  /** Excedente ainda livre; negativo se o que foi guardado passou do que sobrou. */
  available: Cents;
  /** Despesas ÷ entradas previstas; null sem entradas. */
  commitment: number | null;
}

/** Um compromisso do mês com data: despesa avulsa ou fatura inteira. */
export type Bill =
  | { type: 'expense'; id: string; date: ISODate; amount: Cents; pending: Cents; occurrence: Occurrence }
  | { type: 'invoice'; id: string; date: ISODate; amount: Cents; pending: Cents; invoice: Invoice };

export interface CardUsage {
  used: Cents;
  available: Cents;
  futureInstallments: Cents;
}

export interface InstallmentPlan {
  series: Series;
  first: Occurrence | null;
  total: number;
  paid: number;
  remaining: number;
  remainingAmount: Cents;
  lastMonth: Month;
}

/**
 * Única fonte de cálculo do sistema. Recebe o banco inteiro e responde por mês.
 *
 * Regra central: despesa no cartão pesa no mês em que a FATURA VENCE, e pagar a
 * fatura só dá baixa. Assim a compra nunca é somada duas vezes.
 */
export class Ledger {
  readonly categories: Category[];
  private readonly storedIds: Set<string>;
  private readonly storedByMonth = new Map<Month, Entry[]>();
  private readonly seriesById: Map<string, Series>;
  private readonly rawCache = new Map<Month, Occurrence[]>();
  private readonly monthCache = new Map<Month, Occurrence[]>();
  private readonly invoiceCache = new Map<string, Invoice>();

  constructor(readonly db: Database, readonly today: ISODate) {
    this.seriesById = new Map(db.series.map((s) => [s.id, s]));
    this.storedIds = new Set(db.entries.map((e) => e.id));
    for (const entry of db.entries) {
      const month = entryMonth(entry);
      const list = this.storedByMonth.get(month);
      if (list) list.push(entry);
      else this.storedByMonth.set(month, [entry]);
    }
    const custom = new Map(db.categories.map((c) => [c.id, c]));
    this.categories = [
      ...DEFAULT_CATEGORIES.map((c) => custom.get(c.id) ?? c),
      ...db.categories.filter((c) => !DEFAULT_CATEGORIES.some((d) => d.id === c.id)),
    ];
  }

  category(id: string): Category | undefined {
    return this.categories.find((c) => c.id === id);
  }
  card(id: string | null): Card | undefined {
    return this.db.cards.find((c) => c.id === id);
  }
  account(id: string | null): Account | undefined {
    return this.db.accounts.find((a) => a.id === id);
  }
  series(id: string | null): Series | undefined {
    return id ? this.seriesById.get(id) : undefined;
  }

  /** Ocorrência `index` de uma repetição, usando o documento próprio se houver. */
  occurrence(series: Series, index: number): Occurrence | null {
    const id = occurrenceId(series.id, index);
    if (this.storedIds.has(id)) {
      const entry = this.db.entries.find((e) => e.id === id)!;
      return entry.skipped ? null : this.withInvoiceStatus(this.present(entry, true));
    }
    return this.withInvoiceStatus(this.present(projectEntry(series, index), false));
  }

  private present(entry: Entry, stored: boolean): Occurrence {
    const series = this.series(entry.seriesId);
    const month = entryMonth(entry);
    const card = this.card(entry.cardId);
    return {
      ...entry,
      month,
      dueDate: card ? invoiceDates(month, card).due : entry.date,
      recurring: series?.mode === 'recurring',
      installment: series?.mode === 'installments' && entry.index !== null
        ? { number: entry.index + 1, total: series.installments ?? 0 }
        : null,
      stored,
    };
  }

  /** Sem a situação da fatura aplicada, para que a própria fatura possa usar. */
  private raw(month: Month): Occurrence[] {
    const cached = this.rawCache.get(month);
    if (cached) return cached;
    const result = (this.storedByMonth.get(month) ?? [])
      .filter((e) => !e.skipped)
      .map((e) => this.present(e, true));
    for (const series of this.db.series) {
      // A fatura pode vencer alguns meses depois da compra; a janela cobre essa folga.
      const distance = monthsBetween(series.startMonth, month);
      const start = Math.max(series.firstIndex, Math.floor((distance - 3) / series.intervalMonths));
      const end = Math.ceil((distance + 2) / series.intervalMonths);
      for (let index = start; index <= end; index++) {
        if (series.endIndex !== null && index >= series.endIndex) break;
        if (this.storedIds.has(occurrenceId(series.id, index))) continue;
        const entry = projectEntry(series, index);
        if (entryMonth(entry) === month) result.push(this.present(entry, false));
      }
    }
    result.sort((a, b) => a.date.localeCompare(b.date) || a.description.localeCompare(b.description));
    this.rawCache.set(month, result);
    return result;
  }

  /** Compra no cartão é "paga" quando a fatura dela está quitada. */
  private withInvoiceStatus(item: Occurrence): Occurrence {
    if (!item.cardId) return item;
    const invoice = this.invoice(item.cardId, item.month);
    const settled = invoice?.status === 'paid';
    return { ...item, settled, settledOn: settled ? invoice.payments.at(-1)?.date ?? null : null };
  }

  occurrences(month: Month): Occurrence[] {
    let list = this.monthCache.get(month);
    if (!list) {
      list = this.raw(month).map((item) => this.withInvoiceStatus(item));
      this.monthCache.set(month, list);
    }
    return list;
  }

  incomes(month: Month): Occurrence[] {
    return this.occurrences(month).filter((o) => o.kind === 'income');
  }
  expenses(month: Month): Occurrence[] {
    return this.occurrences(month).filter((o) => o.kind === 'expense');
  }

  invoice(cardId: string, month: Month): Invoice | null {
    const key = `${cardId}|${month}`;
    const cached = this.invoiceCache.get(key);
    if (cached) return cached;
    const card = this.card(cardId);
    if (!card) return null;
    const items = this.raw(month).filter((o) => o.cardId === cardId);
    const payments = this.db.payments
      .filter((p) => p.cardId === cardId && p.invoiceMonth === month)
      .sort((a, b) => a.date.localeCompare(b.date));
    const total = sumBy(items, (o) => o.amount);
    const paidTotal = sumBy(payments, (p) => p.amount);
    const paid = Math.min(paidTotal, total);
    const { closing, due } = invoiceDates(month, card);
    let status: InvoiceStatus;
    if (total === 0 && paidTotal === 0) status = 'empty';
    else if (paid >= total) status = 'paid';
    else if (this.today > due) status = 'overdue';
    else if (this.today >= closing) status = 'closed';
    else status = month === openInvoiceMonth(this.today, card) ? 'open' : 'future';
    const invoice: Invoice = {
      card, month, items, total, paid, payments, closing, due, status,
      pending: total - paid,
      credit: paidTotal - paid,
    };
    this.invoiceCache.set(key, invoice);
    return invoice;
  }

  /** Compromissos do mês, sem repetir: compras do cartão aparecem dentro da fatura. */
  bills(month: Month): Bill[] {
    const direct = this.expenses(month)
      // Sem o cartão não há fatura; a compra ainda precisa aparecer na soma.
      .filter((o) => !this.card(o.cardId))
      .map((occurrence): Bill => ({
        type: 'expense', id: occurrence.id, date: occurrence.date, amount: occurrence.amount,
        pending: occurrence.settled ? 0 : occurrence.amount, occurrence,
      }));
    const invoices = this.db.cards
      .map((card) => this.invoice(card.id, month)!)
      .filter((invoice) => invoice.total > 0)
      .map((invoice): Bill => ({
        type: 'invoice', id: `${invoice.card.id}-${month}`, date: invoice.due, amount: invoice.total,
        pending: invoice.pending, invoice,
      }));
    return [...direct, ...invoices].sort((a, b) => a.date.localeCompare(b.date));
  }

  summary(month: Month): MonthSummary {
    const incomes = this.incomes(month);
    const bills = this.bills(month);
    const incomePlanned = sumBy(incomes, (o) => o.amount);
    const incomeReceived = sumBy(incomes, (o) => (o.settled ? o.amount : 0));
    const expensePlanned = sumBy(bills, (b) => b.amount);
    const expensePending = sumBy(bills, (b) => b.pending);
    const expensePaid = expensePlanned - expensePending;
    const projected = incomePlanned - expensePlanned;
    const allocated = sumBy(
      this.db.contributions.filter((c) => c.month === month), (c) => c.amount);
    return {
      month, incomePlanned, incomeReceived,
      incomePending: incomePlanned - incomeReceived,
      expensePlanned, expensePaid, expensePending, projected,
      realized: incomeReceived - expensePaid,
      shortfall: Math.max(0, -projected),
      allocated,
      available: Math.max(0, projected) - allocated,
      commitment: incomePlanned > 0 ? expensePlanned / incomePlanned : null,
    };
  }

  /** Escolha da pessoa ou, em despesa anterior à classificação, sugestão da categoria. */
  needOf(item: Pick<Entry, 'need' | 'categoryId'>): Need {
    return item.need ?? suggestedNeed(this.category(item.categoryId));
  }

  /** Essenciais e outras. A soma das duas é sempre igual à das despesas em `summary`. */
  needs(month: Month): Record<Need, NeedTotal> {
    const totals = { essential: { planned: 0, paid: 0, pending: 0 }, other: { planned: 0, paid: 0, pending: 0 } };
    for (const bill of this.bills(month)) {
      const items = bill.type === 'invoice' ? bill.invoice.items : [bill.occurrence];
      const essential = sumBy(items, (o) => (this.needOf(o) === 'essential' ? o.amount : 0));
      // Fatura paga em parte: o pagamento é repartido na proporção das compras.
      const paid = bill.amount - bill.pending;
      const paidEssential = Math.round(paid * (essential / bill.amount));
      const add = (need: Need, planned: Cents, done: Cents) => {
        totals[need].planned += planned;
        totals[need].paid += done;
        totals[need].pending += planned - done;
      };
      add('essential', essential, paidEssential);
      add('other', bill.amount - essential, paid - paidEssential);
    }
    return totals;
  }

  /** Nomes já usados, do mais recente ao mais antigo, com o último lançamento de cada um. */
  names(kind: EntryKind): (Pick<Entry, 'description' | 'categoryId' | 'need' | 'nature'>)[] {
    const latest = new Map<string, Pick<Entry, 'description' | 'categoryId' | 'need' | 'nature'>>();
    const all = [
      ...this.db.entries.filter((e) => !e.skipped),
      ...this.db.series.map((s) => ({ ...s.revisions[s.revisions.length - 1], createdAt: s.createdAt })),
    ].filter((e) => e.kind === kind).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    for (const e of all) if (!latest.has(normalize(e.description))) latest.set(normalize(e.description), e);
    return [...latest.values()];
  }

  /** Primeiro mês com algum registro. */
  firstMonth(): Month {
    const months = [
      ...this.db.entries.map((e) => entryMonth(e)),
      ...this.db.series.map((s) => addMonths(s.startMonth, s.firstIndex * s.intervalMonths)),
    ];
    return months.reduce((min, m) => (m < min ? m : min), monthOf(this.today));
  }

  /** Vencidos e não pagos de meses anteriores. Não entram na conta do mês atual. */
  overdueBefore(month: Month): Bill[] {
    const result: Bill[] = [];
    for (let m = this.firstMonth(); m < month; m = addMonths(m, 1)) {
      result.push(...this.bills(m).filter((b) => b.pending > 0 && b.date < this.today));
    }
    return result;
  }

  cardUsage(card: Card): CardUsage {
    const open = openInvoiceMonth(this.today, card);
    let last = open;
    for (const entry of this.db.entries) {
      if (entry.cardId === card.id && entryMonth(entry) > last) last = entryMonth(entry);
    }
    for (const series of this.db.series) {
      if (series.mode !== 'installments' || series.endIndex === null) continue;
      if (!series.revisions.some((r) => r.cardId === card.id)) continue;
      const month = entryMonth(projectEntry(series, series.endIndex - 1));
      if (month > last) last = month;
    }
    let used = 0;
    let futureInstallments = 0;
    for (let m = this.firstMonth(); m <= last; m = addMonths(m, 1)) {
      const invoice = this.invoice(card.id, m)!;
      // Parcela futura já ocupa limite; assinatura futura ainda não foi cobrada.
      const charged = invoice.items.filter((o) => !o.recurring || o.date <= this.today);
      used += Math.max(0, sumBy(charged, (o) => o.amount) - invoice.paid);
      if (m > open) futureInstallments += sumBy(charged.filter((o) => o.installment), (o) => o.amount);
    }
    return { used, available: card.limit - used, futureInstallments };
  }

  installmentPlan(series: Series): InstallmentPlan {
    const total = series.installments ?? 0;
    let paid = series.firstIndex;
    let remaining = 0;
    let remainingAmount = 0;
    let first: Occurrence | null = null;
    let lastMonth = series.startMonth;
    for (let index = series.firstIndex; index < total; index++) {
      const beyondEnd = series.endIndex !== null && index >= series.endIndex;
      if (beyondEnd && !this.storedIds.has(occurrenceId(series.id, index))) continue;
      const item = this.occurrence(series, index);
      if (!item) continue;
      first ??= item;
      lastMonth = item.month;
      if (item.settled) paid++;
      else {
        remaining++;
        remainingAmount += item.amount;
      }
    }
    return { series, first, total, paid, remaining, remainingAmount, lastMonth };
  }

  goalBalance(goal: Goal): Cents {
    return goal.initial + sumBy(
      this.db.contributions.filter((c) => c.goalId === goal.id), (c) => c.amount);
  }

  /** O que passou por uma conta no mês, segundo as baixas registradas. */
  accountFlow(accountId: string, month: Month): { received: Cents; paid: Cents } {
    const paidOn = (date: ISODate | null) => date !== null && monthOf(date) === month;
    let received = 0;
    let paid = 0;
    // A baixa pode ocorrer em mês diferente do vencimento, por isso olha todos os documentos.
    for (const e of this.db.entries) {
      if (e.accountId !== accountId || !e.settled || e.skipped || !paidOn(e.settledOn)) continue;
      if (e.kind === 'income') received += e.amount;
      else paid += e.amount;
    }
    for (const p of this.db.payments) {
      if (p.accountId === accountId && paidOn(p.date)) paid += p.amount;
    }
    return { received, paid };
  }

  /** Repetições e parcelamentos que ainda vão gerar lançamentos com este cadastro. */
  ongoing(field: 'cardId' | 'accountId' | 'categoryId', id: string): number {
    const now = monthOf(this.today);
    return this.db.series.filter((s) => {
      const last = s.revisions[s.revisions.length - 1];
      return last[field] === id && (s.endIndex === null ||
        (s.endIndex > s.firstIndex && entryMonth(projectEntry(s, s.endIndex - 1)) >= now));
    }).length;
  }

  /** Quantos registros dependem de um cadastro. */
  references(field: 'cardId' | 'accountId' | 'categoryId', id: string): number {
    return (
      this.db.entries.filter((e) => e[field] === id).length +
      this.db.series.filter((s) => s.revisions.some((r) => r[field] === id)).length +
      (field === 'categoryId' ? 0 : this.db.payments.filter((p) => p[field] === id).length)
    );
  }

  tags(): string[] {
    const all = [...this.db.entries, ...this.db.series.flatMap((s) => s.revisions)].map((e) => e.tag);
    return [...new Set(all.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  }

  personTotals(month: Month): Record<PersonId, { income: Cents; expense: Cents }> {
    const totals = { gui: { income: 0, expense: 0 }, tati: { income: 0, expense: 0 } };
    for (const o of this.occurrences(month)) totals[o.person][o.kind] += o.amount;
    return totals;
  }
}

export const suggestedNeed = (category: Category | undefined): Need =>
  category && !category.adjustable ? 'essential' : 'other';

export const entryMonth = (entry: Pick<Entry, 'cardId' | 'invoiceMonth' | 'date'>): Month =>
  entry.cardId && entry.invoiceMonth ? entry.invoiceMonth : monthOf(entry.date);

/** Calcula a ocorrência de uma repetição sem precisar gravá-la. */
export function projectEntry(series: Series, index: number): Entry {
  const { from, day, remainder, invoiceMonth, ...fields } = revisionAt(series, index);
  return {
    ...fields,
    id: occurrenceId(series.id, index),
    amount: fields.amount + (index < remainder ? 1 : 0),
    date: dateIn(addMonths(series.startMonth, index * series.intervalMonths), day),
    invoiceMonth: invoiceMonth ? addMonths(invoiceMonth, (index - from) * series.intervalMonths) : null,
    settled: false,
    settledOn: null,
    seriesId: series.id,
    index,
    skipped: false,
    createdAt: series.createdAt,
  };
}
