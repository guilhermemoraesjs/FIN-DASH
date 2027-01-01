import { isArchived } from './archive';
import { invoiceMonthFor, openInvoiceMonth } from './cards';
import { addMonths, dayOf, isDate, isMonth, monthOf, monthsBetween, type ISODate, type Month } from './dates';
import { projectEntry, type Invoice, type Ledger } from './ledger';
import { formatMoney, MAX_AMOUNT, splitCents, sumBy, type Cents } from './money';
import { MAX_LITERS } from './schema';
import { FUEL, isGuis, UBER } from './seed';
import type {
  Card, Contribution, Entry, EntryFields, Goal, InvoicePayment, Occurrence, Op, PersonId, Revision, Series,
} from './types';

/** O que o formulário de lançamento entrega. */
export interface EntryDraft extends EntryFields {
  /** Só entradas avulsas: quando informado, `amount` é o valor bruto. */
  costs?: Cents;
  /** Gasolina do dia de Uber. Não muda o valor. */
  fuel?: Cents;
  /** Mililitros abastecidos. */
  liters?: number;
  date: ISODate;
  invoiceMonth: Month | null;
  settled: boolean;
  settledOn: ISODate | null;
  repeat: 'none' | 'recurring' | 'installments';
  intervalMonths: number;
  /** Último mês da recorrência; null = sem fim. */
  endMonth: Month | null;
  installments: number;
  /** Número da próxima parcela a controlar (1 = compra nova). */
  firstInstallment: number;
  /** Se `amount` é o total da compra ou o valor de cada parcela. */
  amountMode: 'total' | 'each';
}

export type Scope = 'one' | 'following' | 'all';
export type Errors = Partial<Record<keyof EntryDraft | 'scope', string>>;

export class ValidationError extends Error {
  constructor(readonly errors: Errors) {
    super(Object.values(errors)[0] ?? 'Dados inválidos');
  }
}

/** Quantos anos à frente uma data pode estar; além disso é quase certo erro de digitação. */
const MAX_YEARS_AHEAD = 10;
const yearOf = (date: ISODate) => Number(date.slice(0, 4));
const newId = () => crypto.randomUUID();
const nowISO = () => new Date().toISOString();

/** O que o lançamento já usava antes da edição. */
type Original = Pick<Occurrence, 'date' | 'cardId' | 'accountId' | 'categoryId'>;

/**
 * Cadastro arquivado só vale para o lançamento que já o usava. Do mesmo modo, uma parcela
 * distante continua editável na data que tinha.
 */
export function validateDraft(draft: EntryDraft, ledger: Ledger, original?: Original): Errors {
  const errors: Errors = {};
  const isExpense = draft.kind === 'expense';
  if (!draft.description.trim()) errors.description = 'Dê um nome ao lançamento.';
  else if (draft.description.length > 100) errors.description = 'Use até 100 caracteres.';
  if (!Number.isSafeInteger(draft.amount) || draft.amount <= 0) errors.amount = 'Informe um valor maior que zero.';
  else if (draft.amount > MAX_AMOUNT) errors.amount = 'Valor alto demais. Confira os números.';
  if (costsOf(draft) && !errors.amount && costsOf(draft) >= draft.amount) {
    errors.costs = 'Os custos precisam ser menores que o valor recebido.';
  }
  if (detailsOf(draft).fuel! > MAX_AMOUNT) errors.fuel = 'Valor alto demais. Confira os números.';
  const { liters } = draft;
  if (draft.categoryId === FUEL && draft.repeat === 'none' && liters !== undefined &&
    !(Number.isInteger(liters) && liters > 0 && liters <= MAX_LITERS)) errors.liters = 'Confira os litros, como 32,5.';
  if (!isDate(draft.date)) errors.date = 'Informe uma data válida.';
  else if (yearOf(draft.date) > Math.max(yearOf(ledger.today) + MAX_YEARS_AHEAD, original ? yearOf(original.date) : 0)) {
    errors.date = 'Essa data está longe demais. Confira o ano.';
  }
  const category = ledger.category(draft.categoryId);
  if (category?.kind !== draft.kind) errors.categoryId = isExpense ? 'Escolha uma categoria.' : 'Escolha uma fonte.';
  else if (isArchived(category) && category.id !== original?.categoryId) errors.categoryId = `${category.name} está arquivada. Escolha outra.`;
  if (draft.accountId && !usesCard(draft)) {
    const account = ledger.account(draft.accountId);
    if (!account) errors.accountId = 'Escolha uma conta da lista.';
    else if (isArchived(account) && account.id !== original?.accountId) errors.accountId = `${account.name} está arquivada. Escolha outra.`;
  }
  if (isExpense) {
    if (!draft.nature) errors.nature = 'Escolha o tipo da despesa.';
    if (!draft.method) errors.method = 'Escolha a forma de pagamento.';
    if (draft.method === 'credit') {
      const card = ledger.card(draft.cardId);
      if (!card) errors.cardId = 'Escolha o cartão usado.';
      else if (isArchived(card) && card.id !== original?.cardId) errors.cardId = `${card.name} está arquivado. Escolha outro.`;
      if (!errors.date && draft.invoiceMonth) {
        const distance = isMonth(draft.invoiceMonth)
          ? monthsBetween(monthOf(draft.date), draft.invoiceMonth) : NaN;
        if (!(distance >= 0 && distance <= 3)) errors.invoiceMonth = 'Essa fatura não combina com a data da compra.';
      }
    }
  }
  if (draft.settled && draft.method !== 'credit') {
    if (!isDate(draft.settledOn)) errors.settledOn = 'Informe quando aconteceu.';
    else if (draft.settledOn > ledger.today) errors.settledOn = 'Essa data ainda não chegou.';
  }
  if (draft.repeat === 'recurring') {
    if (![1, 2, 3, 6, 12].includes(draft.intervalMonths)) errors.intervalMonths = 'Escolha a frequência.';
    if (draft.endMonth !== null && !errors.date &&
      (!isMonth(draft.endMonth) || draft.endMonth < monthOf(draft.date))) {
      errors.endMonth = 'O fim precisa ser depois do início.';
    }
  }
  if (draft.repeat === 'installments') {
    const { installments: n, firstInstallment: first } = draft;
    if (!Number.isInteger(n) || n < 2 || n > 480) errors.installments = 'Use de 2 a 480 parcelas.';
    else if (!Number.isInteger(first) || first < 1 || first > n) {
      errors.firstInstallment = `Use um número de 1 a ${n}.`;
    } else if (!errors.amount && draft.amountMode === 'total' && draft.amount < n) {
      errors.amount = 'Valor baixo demais para dividir.';
    }
  }
  return errors;
}

function assertValid(draft: EntryDraft, ledger: Ledger, original?: Original) {
  const errors = validateDraft(draft, ledger, original);
  if (Object.keys(errors).length) throw new ValidationError(errors);
}

/** Só despesa usa cartão, mesmo que o rascunho traga um cartão escolhido antes. */
const usesCard = (draft: EntryDraft) => draft.kind === 'expense' && draft.method === 'credit';

/** Custo só existe em entrada avulsa; repetição não tem como saber o de cada mês. */
const costsOf = (draft: EntryDraft): Cents => (draft.kind === 'income' && draft.repeat === 'none' ? draft.costs ?? 0 : 0);

/** Gasolina do dia e litros: só em lançamento avulso, e só na fonte ou categoria deles. */
function detailsOf(draft: EntryDraft): Pick<Entry, 'fuel' | 'liters'> {
  if (draft.repeat !== 'none') return {};
  if (draft.categoryId === UBER && draft.fuel) return { fuel: draft.fuel };
  return draft.categoryId === FUEL && draft.liters ? { liters: draft.liters } : {};
}

/** Garante coerência entre tipo, forma de pagamento, conta e cartão. */
function fieldsOf(draft: EntryDraft): EntryFields {
  const isExpense = draft.kind === 'expense';
  const onCard = usesCard(draft);
  return {
    kind: draft.kind,
    description: draft.description.trim(),
    amount: draft.amount - costsOf(draft),
    person: isGuis(draft.categoryId) ? 'gui' : draft.person,
    categoryId: draft.categoryId,
    notes: draft.notes.trim(),
    tag: draft.tag.trim(),
    nature: isExpense ? draft.nature : null,
    ...(isExpense && draft.need ? { need: draft.need } : {}),
    method: isExpense ? draft.method : null,
    accountId: onCard ? null : draft.accountId,
    cardId: onCard ? draft.cardId : null,
  };
}

function invoiceOf(draft: EntryDraft, ledger: Ledger): Month | null {
  const card = usesCard(draft) ? ledger.card(draft.cardId) : undefined;
  return card ? draft.invoiceMonth ?? invoiceMonthFor(draft.date, card) : null;
}

function statusOf(draft: EntryDraft): Pick<Entry, 'settled' | 'settledOn'> {
  const settled = draft.settled && !usesCard(draft);
  return { settled, settledOn: settled ? draft.settledOn : null };
}

/** O que muda em um lançamento já existente. */
function edited(item: Occurrence, draft: EntryDraft, ledger: Ledger): Entry {
  const { costs: _costs, fuel: _fuel, liters: _liters, ...entry } = toEntry(item);
  const costs = costsOf(draft);
  return {
    ...entry, ...fieldsOf(draft), ...statusOf(draft), ...(costs ? { costs } : {}), ...detailsOf(draft),
    date: draft.date, invoiceMonth: invoiceOf(draft, ledger),
  };
}

const setEntry = (doc: Entry): Op => ({ type: 'set', collection: 'entries', doc });
const setSeries = (doc: Series): Op => ({ type: 'set', collection: 'series', doc });
const removeEntry = (id: string): Op => ({ type: 'delete', collection: 'entries', id });

/** `id` fixo quando a despesa nasce de um item de compra: registrar de novo cai no mesmo documento. */
export function createEntry(draft: EntryDraft, ledger: Ledger, id: string = newId()): Op[] {
  assertValid(draft, ledger);
  const fields = fieldsOf(draft);
  const invoiceMonth = invoiceOf(draft, ledger);
  if (draft.repeat === 'none') {
    return [setEntry({
      ...fields, ...statusOf(draft), ...(costsOf(draft) ? { costs: costsOf(draft) } : {}), ...detailsOf(draft), id, date: draft.date, invoiceMonth,
      seriesId: null, index: null, skipped: false, createdAt: nowISO(),
    })];
  }
  const parcelled = draft.repeat === 'installments';
  const firstIndex = parcelled ? draft.firstInstallment - 1 : 0;
  const interval = parcelled ? 1 : draft.intervalMonths;
  const split = parcelled && draft.amountMode === 'total'
    ? splitCents(draft.amount, draft.installments)
    : { base: draft.amount, remainder: 0 };
  const series: Series = {
    id,
    kind: draft.kind,
    mode: parcelled ? 'installments' : 'recurring',
    startMonth: addMonths(monthOf(draft.date), -firstIndex * interval),
    intervalMonths: interval,
    firstIndex,
    endIndex: parcelled
      ? draft.installments
      : draft.endMonth === null
        ? null
        : Math.floor(monthsBetween(monthOf(draft.date), draft.endMonth) / interval) + 1,
    installments: parcelled ? draft.installments : null,
    revisions: [{
      ...fields, amount: split.base, remainder: split.remainder,
      from: firstIndex, day: dayOf(draft.date), invoiceMonth,
    }],
    createdAt: nowISO(),
  };
  const ops: Op[] = [setSeries(series)];
  const status = statusOf(draft);
  if (status.settled) ops.push(setEntry({ ...projectEntry(series, firstIndex), ...status }));
  return ops;
}

/** Documento gravável de uma ocorrência, sem os campos calculados para a tela. */
export function toEntry(item: Occurrence): Entry {
  const { month: _m, dueDate: _d, recurring: _r, installment: _i, stored: _s, ...entry } = item;
  return entry.cardId ? { ...entry, settled: false, settledOn: null } : entry;
}

const storedFrom = (ledger: Ledger, seriesId: string, index: number) =>
  ledger.db.entries.filter((e) => e.seriesId === seriesId && e.index !== null && e.index >= index);

export function updateEntry(item: Occurrence, draft: EntryDraft, scope: Scope, ledger: Ledger): Op[] {
  assertValid({ ...draft, repeat: item.seriesId ? 'none' : draft.repeat }, ledger, item);
  const series = ledger.series(item.seriesId);

  if (!series || item.index === null) {
    if (draft.repeat !== 'none') {
      // O item de compra continua apontando para a despesa depois que ela vira repetição.
      const linked = ledger.db.purchases.some((p) => p.expenseId === item.id);
      return [removeEntry(item.id), ...createEntry(draft, ledger, linked ? item.id : undefined)];
    }
    return [setEntry(edited(item, draft, ledger))];
  }

  if (scope === 'one') return [setEntry(edited(item, draft, ledger))];

  const index = item.index;
  const expected = addMonths(series.startMonth, index * series.intervalMonths);
  if (monthOf(draft.date) !== expected) {
    throw new ValidationError({
      date: 'Para mudar os próximos, altere só o dia. Trocar o mês vale apenas para este lançamento.',
    });
  }
  // Valor intocado preserva a distribuição dos centavos entre as parcelas.
  const current = projectEntry(series, index);
  const previous = series.revisions.filter((r) => r.from <= index).at(-1)!;
  const sameAmount = draft.amount === current.amount;
  const revision: Revision = {
    ...fieldsOf(draft),
    amount: sameAmount ? previous.amount : draft.amount,
    remainder: sameAmount ? previous.remainder : 0,
    from: index,
    day: dayOf(draft.date),
    invoiceMonth: invoiceOf(draft, ledger),
  };
  const updated: Series = {
    ...series,
    revisions: [...series.revisions.filter((r) => r.from < index), revision],
  };
  const ops: Op[] = [setSeries(updated)];
  // Pagos e removidos ficam como estão; edições ainda pendentes seguem a nova regra.
  for (const entry of storedFrom(ledger, series.id, index)) {
    if (entry.index === index || (!entry.settled && !entry.skipped)) ops.push(removeEntry(entry.id));
  }
  const status = statusOf(draft);
  if (status.settled) {
    const stored = { ...projectEntry(updated, index), ...status };
    return [...ops.filter((op) => !(op.type === 'delete' && op.id === stored.id)), setEntry(stored)];
  }
  return ops;
}

export function deleteEntry(item: Occurrence, scope: Scope, ledger: Ledger): Op[] {
  const series = ledger.series(item.seriesId);
  if (!series || item.index === null) return [removeEntry(item.id)];
  const index = item.index;
  if (scope === 'one') {
    return [setEntry({ ...toEntry(item), settled: false, settledOn: null, skipped: true })];
  }
  const following = storedFrom(ledger, series.id, index);
  // Pagamentos posteriores já registrados só somem quando se apaga a repetição inteira.
  const kept = following.filter((e) => e.index !== index && e.settled);
  if (scope === 'all' || (index <= series.firstIndex && kept.length === 0)) {
    return [
      { type: 'delete', collection: 'series', id: series.id },
      ...storedFrom(ledger, series.id, 0).map((e) => removeEntry(e.id)),
    ];
  }
  const revisions = series.revisions.filter((r) => r.from < index);
  return [
    setSeries({ ...series, endIndex: index, revisions: revisions.length ? revisions : series.revisions }),
    ...following.filter((e) => !kept.includes(e)).map((e) => removeEntry(e.id)),
  ];
}

/** Marca como pago/recebido ou desfaz. Compras no cartão só mudam pela fatura. */
export function setSettled(item: Occurrence, settled: boolean, date: ISODate): Op[] {
  if (item.cardId) throw new Error('Compras no cartão são quitadas pelo pagamento da fatura.');
  return [setEntry({ ...toEntry(item), settled, settledOn: settled ? date : null })];
}

export function payInvoice(
  invoice: Invoice, amount: Cents, date: ISODate, accountId: string | null, today: ISODate,
): Op[] {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Informe um valor maior que zero.');
  if (amount > invoice.pending) {
    throw new Error(`O valor passa do que falta pagar (${formatMoney(invoice.pending)}).`);
  }
  if (!isDate(date)) throw new Error('Informe uma data válida.');
  if (date > today) throw new Error('A data do pagamento ainda não chegou.');
  // Id único: dois pagamentos simultâneos nunca ocupam o mesmo lugar. Excesso é conferido no envio.
  const doc: InvoicePayment = {
    id: newId(), cardId: invoice.card.id, invoiceMonth: invoice.month, amount, date, accountId,
  };
  return [{ type: 'set', collection: 'payments', doc }];
}

/** Muda os dias do cartão sem reescrever as datas das faturas que já fecharam ou estão abertas. */
export function changeCycle(card: Card, closingDay: number, dueDay: number, today: ISODate): Card {
  if (closingDay === card.closingDay && dueDay === card.dueDay) return card;
  const until = openInvoiceMonth(today, card);
  const past = card.past ?? [];
  const covered = past.length > 0 && past[past.length - 1].until >= until;
  return {
    ...card, closingDay, dueDay,
    past: covered ? past : [...past, { until, closingDay: card.closingDay, dueDay: card.dueDay }].slice(-10),
  };
}

export function contribute(
  goal: Goal,
  input: { amount: Cents; date: ISODate; month: Month | null; person: PersonId },
  ledger: Ledger,
): Op[] {
  const { amount, date, month, person } = input;
  if (!Number.isSafeInteger(amount) || amount === 0) throw new Error('Informe um valor maior que zero.');
  if (!isDate(date)) throw new Error('Informe uma data válida.');
  if (amount > 0 && goal.archived) throw new Error('Esta meta está arquivada. Desarquive para guardar mais.');
  if (amount < 0 && -amount > ledger.goalBalance(goal)) {
    throw new Error(`Só há ${formatMoney(ledger.goalBalance(goal))} guardados nesta meta.`);
  }
  if (amount > 0 && month) {
    const { available } = ledger.summary(month);
    if (amount > available) {
      throw new Error(`O excedente livre do mês é ${formatMoney(Math.max(0, available))}.`);
    }
  }
  const doc: Contribution = { id: newId(), goalId: goal.id, amount, date, month: amount > 0 ? month : null, person };
  return [{ type: 'set', collection: 'contributions', doc }];
}

export function deleteContribution(contribution: Contribution, goal: Goal, ledger: Ledger): Op[] {
  if (ledger.goalBalance(goal) - contribution.amount < 0) {
    throw new Error('Esse valor já foi retirado da meta. Apague a retirada primeiro.');
  }
  return [{ type: 'delete', collection: 'contributions', id: contribution.id }];
}

/** Rascunho preenchido a partir de um lançamento existente. */
export const draftFrom = (item: Occurrence): EntryDraft => ({
  ...toEntry(item),
  amount: item.amount + (item.costs ?? 0),
  repeat: 'none', intervalMonths: 1, endMonth: null,
  installments: 2, firstInstallment: 1, amountMode: 'total',
});

/** Valor total de um parcelamento, incluindo parcelas anteriores ao controle. */
export const installmentTotal = (series: Series): Cents =>
  sumBy(Array.from({ length: series.installments ?? 0 }, (_, i) => i), (i) => projectEntry(series, i).amount);
