import type { ISODate, Month } from './dates';
import type { Cents } from './money';

export type PersonId = 'gui' | 'tati';
export const PEOPLE: readonly { id: PersonId; name: string }[] = [
  { id: 'gui', name: 'Gui' },
  { id: 'tati', name: 'Tati' },
];
export const personName = (id: PersonId): string => (id === 'gui' ? 'Gui' : 'Tati');

export type EntryKind = 'income' | 'expense';
export type Nature = 'fixed' | 'variable' | 'oneoff';
/** Essencial = o mês não funciona sem ela. Independe da categoria. */
export type Need = 'essential' | 'other';
export type PaymentMethod = 'pix' | 'debit' | 'boleto' | 'transfer' | 'cash' | 'credit';

/** O que descreve um lançamento, seja ele avulso ou gerado por uma repetição. */
export interface EntryFields {
  kind: EntryKind;
  description: string;
  amount: Cents;
  person: PersonId;
  categoryId: string;
  notes: string;
  /** Etiqueta livre que cruza categorias, ex.: "Viagem Europa". */
  tag: string;
  /** Só despesas. */
  nature: Nature | null;
  /** Só despesas. Ausente nas anteriores à classificação: vale a sugestão da categoria. */
  need?: Need;
  method: PaymentMethod | null;
  accountId: string | null;
  cardId: string | null;
}

/**
 * Lançamento gravado: avulso (seriesId null) ou uma ocorrência de repetição
 * que foi paga, editada ou removida individualmente.
 */
export interface Entry extends EntryFields {
  id: string;
  /** Receita: data prevista. Despesa: vencimento. Cartão: data da compra. */
  date: ISODate;
  /** Só cartão: mês em que a fatura vence. Fixado ao salvar. */
  invoiceMonth: Month | null;
  settled: boolean;
  settledOn: ISODate | null;
  seriesId: string | null;
  index: number | null;
  skipped: boolean;
  /** Só entradas: custos já descontados de `amount`, que é o valor líquido. */
  costs?: Cents;
  /** Só ganhos do Uber: gasolina gasta no dia. Informativa, nunca desconta de `amount`, que é o bruto. */
  fuel?: Cents;
  /** Só abastecimentos: mililitros. */
  liters?: number;
  createdAt: string;
}

/** Condições que valem a partir de uma ocorrência; o passado nunca é reescrito. */
export interface Revision extends EntryFields {
  from: number;
  day: number;
  /** Centavos extras distribuídos às parcelas iniciais (número < remainder). */
  remainder: number;
  /** Mês da fatura da ocorrência `from`. */
  invoiceMonth: Month | null;
}

export interface Series {
  id: string;
  kind: EntryKind;
  mode: 'recurring' | 'installments';
  /** Mês da ocorrência de índice 0. */
  startMonth: Month;
  intervalMonths: number;
  /** Primeira ocorrência controlada (parcelamentos já em andamento começam > 0). */
  firstIndex: number;
  /** Exclusivo; null = sem fim. */
  endIndex: number | null;
  /** Só parcelamentos: número total de parcelas. */
  installments: number | null;
  revisions: Revision[];
  createdAt: string;
}

/** Faturas até `until` (inclusive) seguem estes dias. */
export interface PastCycle {
  until: Month;
  closingDay: number;
  dueDay: number;
}

export interface Card {
  id: string;
  name: string;
  institution: string;
  limit: Cents;
  closingDay: number;
  dueDay: number;
  /** Dias que valiam antes de uma mudança, do mais antigo ao mais novo. */
  past?: PastCycle[];
  person: PersonId;
  active: boolean;
  color: string;
}

export type AccountType = 'checking' | 'savings' | 'cash' | 'wallet';

export interface Account {
  id: string;
  name: string;
  institution: string;
  type: AccountType;
  person: PersonId;
  active: boolean;
}

export interface Category {
  id: string;
  kind: EntryKind;
  name: string;
  icon: string;
  /** Despesas que dá para reduzir ou adiar. */
  adjustable: boolean;
  active: boolean;
  /** Só fontes de entrada. Ausente = padrão da fonte (ver `isExtra`). */
  extra?: boolean;
}

/** Baixa de fatura. Não é despesa: as compras já são. */
export interface InvoicePayment {
  id: string;
  cardId: string;
  invoiceMonth: Month;
  amount: Cents;
  date: ISODate;
  accountId: string | null;
}

export type GoalType = 'reserve' | 'travel' | 'purchase' | 'investment' | 'other';

export interface Goal {
  id: string;
  name: string;
  type: GoalType;
  target: Cents;
  /** Quanto já existia ao criar a meta. */
  initial: Cents;
  deadline: Month | null;
  archived: boolean;
  createdAt: string;
}

export interface Contribution {
  id: string;
  goalId: string;
  /** Mês cujo excedente financiou o aporte; null = fora do orçamento mensal. */
  month: Month | null;
  /** Negativo = retirada. */
  amount: Cents;
  date: ISODate;
  person: PersonId;
}

/** Metas de renda extra de um mês. O que foi ganho fica nas entradas, nunca aqui. */
export interface MonthPlan {
  /** O próprio mês: os dois aparelhos escrevem sempre no mesmo registro. */
  id: Month;
  /** Meta voluntária; vale quando passa da necessidade. 0 = nenhuma. */
  goal: Cents;
  /** Unidade de `uber` e `shifts`: centavos ou pontos percentuais do total a gerar. */
  split: 'value' | 'percent';
  /** null = não definida. */
  uber: number | null;
  /** null = quantidade planejada × valor do plantão. */
  shifts: number | null;
  uberDays: number;
  shiftCount: number;
  /** null = o último valor definido em um mês anterior. */
  shiftValue: Cents | null;
}

export type PurchaseCategory = 'home' | 'food' | 'clothing' | 'personal' | 'electronics' | 'gifts' | 'other';

/** Item da lista de compras. É só um lembrete: nada aqui entra em cálculo financeiro. */
export interface Purchase {
  id: string;
  name: string;
  category: PurchaseCategory;
  /** Lista do mês em que pretendem comprar. */
  month: Month;
  person: PersonId | null;
  /** Estimativa; null = não informada. */
  amount: Cents | null;
  notes: string;
  bought: boolean;
  boughtOn: ISODate | null;
  /** Lançamento ou repetição registrado a partir do item. Pode já ter sido apagado em Saídas. */
  expenseId: string | null;
  createdAt: string;
}

export interface Database {
  entries: Entry[];
  series: Series[];
  cards: Card[];
  accounts: Account[];
  categories: Category[];
  payments: InvoicePayment[];
  goals: Goal[];
  contributions: Contribution[];
  plans: MonthPlan[];
  purchases: Purchase[];
}

export type CollectionName = keyof Database;
export const COLLECTIONS: readonly CollectionName[] = [
  'entries', 'series', 'cards', 'accounts', 'categories', 'payments', 'goals', 'contributions', 'plans', 'purchases',
];

export type DocOf<C extends CollectionName> = Database[C][number];
export type Doc = DocOf<CollectionName>;

/** Gravações sempre viajam em lote atômico. */
export type Op =
  | { [C in CollectionName]: { type: 'set'; collection: C; doc: DocOf<C> } }[CollectionName]
  | { type: 'delete'; collection: CollectionName; id: string };

export const emptyDatabase = (): Database => ({
  entries: [], series: [], cards: [], accounts: [],
  categories: [], payments: [], goals: [], contributions: [], plans: [], purchases: [],
});

/** Lançamento pronto para tela e cálculo. */
export interface Occurrence extends Entry {
  /** Mês em que pesa no orçamento. */
  month: Month;
  /** Data em que o dinheiro sai ou entra (cartão: vencimento da fatura). */
  dueDate: ISODate;
  recurring: boolean;
  installment: { number: number; total: number } | null;
  /** true quando existe documento próprio em `entries`. */
  stored: boolean;
}
