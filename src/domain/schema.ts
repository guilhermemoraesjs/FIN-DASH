import { isDate, isMonth } from './dates';
import { MAX_AMOUNT } from './money';
import { DEFAULT_CATEGORIES, FUEL, UBER } from './seed';
import { COLLECTIONS, type CollectionName, type Database, type Doc, type EntryKind } from './types';

/**
 * Formato exato de cada documento. Vale para backup, para o resultado de uma mesclagem e para
 * toda gravação. `firestore.rules` repete estas regras no servidor: ao mudar um, mude o outro.
 */
type Check = (value: unknown, doc: Record<string, unknown>) => boolean;

const text = (max: number, min = 0): Check => (v) => typeof v === 'string' && v.length <= max && v.trim().length >= min;
const oneOf = (...options: unknown[]): Check => (v) => options.includes(v);
const int = (min: number, max: number): Check => (v) => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;
const orNull = (check: Check): Check => (v, d) => v === null || check(v, d);
/** Mil litros, em mililitros. */
export const MAX_LITERS = 1_000_000;
const bool: Check = (v) => typeof v === 'boolean';
const money = int(1, MAX_AMOUNT);
const day = int(1, 31);
const index = int(0, 10000);
const person = oneOf('gui', 'tati');
const kind = oneOf('income', 'expense');
export const isId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,100}$/.test(v);

const fields: Record<string, Check> = {
  kind,
  description: text(100, 1),
  amount: money,
  person,
  categoryId: isId,
  notes: text(500),
  tag: text(40),
  nature: (v, d) => (d.kind === 'income' ? v === null : oneOf('fixed', 'variable', 'oneoff')(v, d)),
  need: (v, d) => v === undefined || (d.kind === 'expense' && oneOf('essential', 'other')(v, d)),
  method: (v, d) => (d.kind === 'income' ? v === null : oneOf('pix', 'debit', 'boleto', 'transfer', 'cash', 'credit')(v, d)),
  accountId: (v, d) => v === null || (d.cardId === null && isId(v)),
  cardId: (v, d) => (d.method === 'credit' ? isId(v) : v === null),
  invoiceMonth: (v, d) => (d.cardId === null ? v === null : isMonth(v)),
};

const share: Check = (v, d) => int(0, d.split === 'percent' ? 100 : MAX_AMOUNT)(v, d);

const revision: Record<string, Check> = { ...fields, from: index, day, remainder: index };
const cycle: Record<string, Check> = { until: isMonth, closingDay: day, dueDay: day };
const listOf = (shape: Record<string, Check>, min: number): Check => (v) =>
  Array.isArray(v) && v.length >= min && v.every((item) => problemIn(item, shape) === null);

const SHAPES: Record<CollectionName, Record<string, Check>> = {
  entries: {
    ...fields,
    id: isId,
    date: isDate,
    // Compra no cartão nunca é paga sozinha: quem paga é a fatura.
    settled: (v, d) => bool(v, d) && !(v && (d.cardId !== null || d.skipped)),
    settledOn: (v, d) => (d.settled ? isDate(v) : v === null),
    seriesId: orNull(isId),
    index: (v, d) => (d.seriesId === null ? v === null : index(v, d) && d.id === `${d.seriesId}__${v}`),
    skipped: bool,
    costs: (v, d) => v === undefined || (d.kind === 'income' && money(v, d)),
    fuel: (v, d) => v === undefined || (d.kind === 'income' && d.categoryId === UBER && money(v, d)),
    liters: (v, d) => v === undefined || (d.kind === 'expense' && d.categoryId === FUEL && int(1, MAX_LITERS)(v, d)),
    createdAt: text(40),
  },
  series: {
    id: isId,
    kind,
    mode: oneOf('recurring', 'installments'),
    startMonth: isMonth,
    intervalMonths: oneOf(1, 2, 3, 6, 12),
    firstIndex: index,
    endIndex: (v, d) => (v === null ? d.mode === 'recurring' : int(0, 10000)(v, d)),
    installments: (v, d) => (d.mode === 'recurring' ? v === null : int(2, 480)(v, d)),
    revisions: (v, d) => listOf(revision, 1)(v, d) &&
      (v as { from: number; kind: string }[]).every((r, i, all) => r.kind === d.kind && (i === 0 || r.from > all[i - 1].from)),
    createdAt: text(40),
  },
  cards: {
    id: isId, name: text(60, 1), institution: text(60), limit: money, closingDay: day,
    dueDay: (v, d) => day(v, d) && v !== d.closingDay,
    past: (v, d) => v === undefined || (listOf(cycle, 0)(v, d) && (v as unknown[]).length <= 10),
    person, active: bool, color: text(40),
  },
  accounts: {
    id: isId, name: text(60, 1), institution: text(60), type: oneOf('checking', 'savings', 'cash', 'wallet'), person, active: bool,
  },
  categories: {
    id: isId, kind, name: text(60, 1), icon: text(40), adjustable: bool, active: bool,
    extra: (v, d) => v === undefined || (d.kind === 'income' && bool(v, d)),
  },
  payments: { id: isId, cardId: isId, invoiceMonth: isMonth, amount: money, date: isDate, accountId: orNull(isId) },
  goals: {
    id: isId, name: text(60, 1), type: oneOf('reserve', 'travel', 'purchase', 'investment', 'other'),
    target: money, initial: int(0, MAX_AMOUNT), deadline: orNull(isMonth), archived: bool, createdAt: text(40),
  },
  contributions: {
    id: isId, goalId: isId, month: (v, d) => v === null || (isMonth(v) && (d.amount as number) > 0),
    amount: (v, d) => v !== 0 && int(-MAX_AMOUNT, MAX_AMOUNT)(v, d), date: isDate, person,
  },
  plans: {
    id: isMonth, goal: int(0, MAX_AMOUNT), split: oneOf('value', 'percent'), uber: orNull(share), shifts: orNull(share),
    uberDays: int(0, 31), shiftCount: int(0, 100), shiftValue: orNull(money),
  },
  purchases: {
    id: isId, name: text(100, 1), category: oneOf('home', 'food', 'clothing', 'personal', 'electronics', 'gifts', 'other'), month: isMonth,
    person: orNull(person), amount: orNull(money), notes: text(500), bought: bool,
    boughtOn: (v, d) => (d.bought ? isDate(v) : v === null), expenseId: orNull(isId), createdAt: text(40),
  },
};

function problemIn(value: unknown, shape: Record<string, Check>): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'formato';
  const doc = value as Record<string, unknown>;
  return Object.keys(doc).find((key) => !(key in shape)) ??
    Object.keys(shape).find((key) => !shape[key](doc[key], doc)) ?? null;
}

/** Nome do primeiro campo inválido, ou null se o documento está certo. */
export const invalidField = (collection: CollectionName, doc: unknown): string | null =>
  problemIn(doc, SHAPES[collection]);

const LABEL: Record<CollectionName, string> = {
  entries: 'Lançamento', series: 'Repetição', cards: 'Cartão', accounts: 'Conta', categories: 'Categoria',
  payments: 'Pagamento de fatura', goals: 'Meta', contributions: 'Movimento de meta', plans: 'Plano do mês', purchases: 'Item de compra',
};
const nameOf = (doc: Record<string, unknown> | null) => {
  const revisions = doc?.revisions as { description?: unknown }[] | undefined;
  const name = doc?.description ?? doc?.name ?? (Array.isArray(revisions) ? revisions[0]?.description : undefined) ?? doc?.id;
  return typeof name === 'string' ? ` “${name.slice(0, 40)}”` : '';
};

/** Confere o banco inteiro: formato, ids repetidos e toda referência entre registros. */
export function findProblems(data: Record<CollectionName, unknown[]>): string[] {
  const problems: string[] = [];
  const ids = {} as Record<CollectionName, Set<unknown>>;
  for (const name of COLLECTIONS) {
    ids[name] = new Set();
    data[name].forEach((doc, i) => {
      const label = `${LABEL[name]} ${i + 1}${nameOf(doc as Record<string, unknown> | null)}`;
      const field = invalidField(name, doc);
      if (field) return void problems.push(`${label}: campo “${field}” inválido`);
      const { id } = doc as Doc;
      if (ids[name].has(id)) problems.push(`${label}: aparece duas vezes`);
      ids[name].add(id);
    });
  }
  if (problems.length) return problems;
  const db = data as unknown as Database;
  const kinds = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c.kind]));
  for (const c of db.categories) {
    if ((kinds.get(c.id) ?? c.kind) !== c.kind) problems.push(`Categoria${nameOf(c as never)}: tipo trocado`);
    kinds.set(c.id, c.kind);
  }
  const need = (label: string, collection: CollectionName, id: string | null, what: string) => {
    if (id !== null && !ids[collection].has(id)) problems.push(`${label}: ${what} não existe`);
  };
  const refs = (label: string, f: { cardId: string | null; accountId: string | null; categoryId: string; kind: EntryKind }) => {
    need(label, 'cards', f.cardId, 'o cartão');
    need(label, 'accounts', f.accountId, 'a conta');
    const kind = kinds.get(f.categoryId);
    if (!kind) problems.push(`${label}: a categoria não existe`);
    else if (kind !== f.kind) problems.push(`${label}: a categoria é de outro tipo`);
  };
  for (const e of db.entries) {
    refs(`Lançamento${nameOf(e as never)}`, e);
    need(`Lançamento${nameOf(e as never)}`, 'series', e.seriesId, 'a repetição');
  }
  for (const s of db.series) s.revisions.forEach((r) => refs(`Repetição${nameOf(s as never)}`, r));
  for (const p of db.payments) {
    need(`Pagamento de ${p.date}`, 'cards', p.cardId, 'o cartão');
    need(`Pagamento de ${p.date}`, 'accounts', p.accountId, 'a conta');
  }
  for (const c of db.contributions) need(`Movimento de ${c.date}`, 'goals', c.goalId, 'a meta');
  return problems;
}
