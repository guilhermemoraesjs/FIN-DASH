import { isArchivable, setArchived } from './archive';
import { projectEntry } from './ledger';
import { registeredBefore, registeredMessage } from './linked';
import { invalidField } from './schema';
import { DEFAULT_CATEGORIES, emptyPlan } from './seed';
import { normalize } from './text';
import type { Category, CollectionName, Database, Doc, Entry, MonthPlan, Op, Series } from './types';

/**
 * Alteração feita por uma pessoa: o que ela via (`base`) e o que ela quis (`after`). No envio,
 * isso é comparado com o que está no servidor, e só o que ela mudou é gravado.
 */
export interface Part {
  collection: CollectionName;
  id: string;
  /** Documento gravado quando a pessoa agiu; null se não havia. */
  before: Doc | null;
  /** null = apagar. */
  after: Doc | null;
  /** O que ela via, mesmo sem documento: mês calculado de uma repetição ou categoria padrão. */
  base: Doc | null;
}

export interface Difference {
  part: number;
  /** Versão do servidor; null = apagada. */
  theirs: Doc | null;
  fields: string[];
  /** Resultado se a pessoa insistir na dela. */
  mine: Doc | null;
  /** Resultado se ficar a do servidor, sem perder o que ela mudou em outros campos. */
  kept: Doc | null;
}

export interface Problem {
  kind: 'edited' | 'deleted' | 'check' | 'rejected';
  message: string;
  differences: Difference[];
  /** Partes que passam a fazer parte da alteração se a pessoa insistir. */
  extra?: Part[];
  /** false = não há como insistir. */
  canForce: boolean;
}

export interface Change {
  id: string;
  at: string;
  label: string;
  parts: Part[];
  /** A pessoa já viu o aviso (fatura paga a mais, por exemplo) e confirmou. */
  accepted?: boolean;
  problem?: Problem;
}

export type Lookup = (collection: CollectionName, id: string) => Doc | null;
export type Write = { collection: CollectionName; id: string; doc: Doc | null };

export const pathOf = (p: { collection: string; id: string }) => `${p.collection}/${p.id}`;

/** Igualdade por conteúdo; a ordem das chaves muda ao passar pelo servidor. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const [x, y] = [a, b] as Record<string, unknown>[];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((key) => same(x[key], y[key]));
}

export function lookupIn(db: Database): Lookup {
  const maps = new Map<CollectionName, Map<string, Doc>>();
  return (collection, id) => {
    let map = maps.get(collection);
    if (!map) maps.set(collection, map = new Map((db[collection] as Doc[]).map((d) => [d.id, d])));
    return map.get(id) ?? null;
  };
}

/** O que existe mesmo sem documento próprio. */
function implicit(collection: CollectionName, id: string, hint: Doc | null, lookup: Lookup): Doc | null {
  if (collection === 'categories') return DEFAULT_CATEGORIES.find((c) => c.id === id) ?? null;
  // Sem isto, a primeira meta de cada um no mesmo mês viraria conflito.
  if (collection === 'plans') return emptyPlan(id);
  if (collection !== 'entries') return null;
  const { seriesId, index } = (hint ?? {}) as Partial<Entry>;
  const series = seriesId ? lookup('series', seriesId) as Series | null : null;
  if (!series || index == null || index < series.firstIndex) return null;
  return series.endIndex !== null && index >= series.endIndex ? null : projectEntry(series, index);
}

/** `db` precisa ser o banco que a pessoa estava vendo ao decidir. */
export function toChange(db: Database, ops: Op[], label: string): Change {
  const lookup = lookupIn(db);
  const parts = new Map<string, Part>();
  for (const op of ops) {
    const id = op.type === 'set' ? op.doc.id : op.id;
    const after = op.type === 'set' ? op.doc : null;
    const before = lookup(op.collection, id);
    parts.set(pathOf({ collection: op.collection, id }), {
      collection: op.collection, id, before, after, base: before ?? implicit(op.collection, id, after, lookup),
    });
  }
  return newChange(label, [...parts.values()].filter((p) => !same(p.before, p.after)));
}

export const newChange = (label: string, parts: Part[]): Change =>
  ({ id: crypto.randomUUID(), at: new Date().toISOString(), label, parts });

/** Desfazer a criação de um cadastro o arquiva: outro aparelho pode já ter usado. */
const undone = (p: Part): Doc | null =>
  p.before ?? (p.collection === 'plans' ? p.base : p.after && isArchivable(p.collection) ? p.base ?? setArchived(p.after, true) : null);

export const invert = (change: Change): Change => newChange('Desfazer', change.parts.map((p) => (
  { ...p, before: p.after, after: undone(p), base: p.after })));

/** Campos que só fazem sentido juntos: nunca mistura metade de um lado com metade do outro. */
function groupOf(collection: CollectionName, field: string, docs: Doc[]): string {
  if (collection === 'entries') {
    if (field === 'settledOn') return 'settled';
    if (field === 'costs') return 'amount';
    if (['method', 'accountId', 'cardId', 'invoiceMonth'].includes(field)) return 'method';
    // No cartão, a data decide a fatura.
    if (field === 'date' && docs.some((d) => (d as Entry).cardId)) return 'method';
  }
  if (collection === 'purchases' && field === 'boughtOn') return 'bought';
  // Reais e porcentagem não se misturam.
  if (collection === 'plans' && ['uber', 'shifts'].includes(field) &&
    new Set(docs.map((d) => (d as MonthPlan).split)).size > 1) return 'split';
  if (collection === 'series' && field === 'endIndex') return 'revisions';
  if (collection === 'cards' && ['dueDay', 'past'].includes(field)) return 'closingDay';
  return field;
}

type Plain = Record<string, unknown>;

function merge(collection: CollectionName, base: Doc, mine: Doc, theirs: Doc) {
  const [b, m, t] = [base, mine, theirs] as unknown as Plain[];
  const groups = new Map<string, string[]>();
  for (const key of new Set([...Object.keys(b), ...Object.keys(m), ...Object.keys(t)])) {
    const group = groupOf(collection, key, [base, mine, theirs]);
    groups.set(group, [...groups.get(group) ?? [], key]);
  }
  const differs = (x: Plain, y: Plain, keys: string[]) => keys.some((k) => !same(x[k], y[k]));
  const take = (from: Plain, keys: string[]) => Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));
  let preferMine: Plain = {};
  let preferTheirs: Plain = {};
  const changed: string[] = [];
  const conflicts: string[] = [];
  for (const [group, keys] of groups) {
    const byMe = differs(b, m, keys);
    const byThem = differs(b, t, keys);
    if (byMe || byThem) changed.push(group);
    if (byMe && byThem && differs(m, t, keys)) conflicts.push(group);
    preferMine = { ...preferMine, ...take(byMe ? m : t, keys) };
    preferTheirs = { ...preferTheirs, ...take(byThem ? t : m, keys) };
  }
  // Apagar um mês e, ao mesmo tempo, mexer nele não são alterações independentes.
  const touched = (x: Plain) => [...groups.values()].some((keys) => differs(b, x, keys));
  const skipRace = collection === 'entries' && touched(m) && touched(t) && !same(m, t) &&
    (b.skipped !== m.skipped || b.skipped !== t.skipped);
  // Cada lado estava certo sozinho, mas a soma dos dois não faz sentido.
  if (skipRace || (!conflicts.length && invalidField(collection, preferMine))) {
    return { conflicts: changed, preferMine: mine, preferTheirs: theirs };
  }
  return { conflicts, preferMine: preferMine as unknown as Doc, preferTheirs: preferTheirs as unknown as Doc };
}

const sameName = (a: Category, b: Category) => a.kind === b.kind && normalize(a.name) === normalize(b.name);
const EDITED = 'Vocês dois mudaram a mesma informação.';

/** Compara a alteração com o servidor. Ou tudo pode ser gravado, ou nada é. */
export function mergeChange(change: Change, lookup: Lookup): { writes: Write[]; problem?: undefined } | { problem: Problem } {
  // `lookup` lê na própria transação: se o outro registrar a mesma compra no meio, ela recomeça e cai aqui.
  const registered = registeredBefore(change.parts, lookup, same);
  if (registered) {
    const itemDeleted = change.parts.some((p) => p.collection === 'purchases' && p.after && p.base && !lookup('purchases', p.id));
    return { problem: { kind: 'check', message: registeredMessage(registered, itemDeleted), differences: [], canForce: false } };
  }
  const writes: Write[] = [];
  const differences: Difference[] = [];
  let deleted = false;
  change.parts.forEach((part, i) => {
    const { collection, id, after, before, base } = part;
    const stored = lookup(collection, id);
    if (after === null) {
      if (!stored) return;
      if (before && same(stored, before)) writes.push({ collection, id, doc: null });
      else differences.push({ part: i, theirs: stored, fields: [], mine: null, kept: stored });
      return;
    }
    if (stored && same(stored, after)) return; // Já chegou: reenvio depois de uma queda.
    if (!base) {
      if (!stored) writes.push({ collection, id, doc: after });
      else if (collection === 'categories' && sameName(stored as Category, after as Category)) return; // Os dois criaram a mesma.
      else differences.push({ part: i, theirs: stored, fields: [], mine: after, kept: stored });
      return;
    }
    const theirs = stored ?? implicit(collection, id, after, lookup);
    if (!theirs) {
      deleted = true;
      const { seriesId } = after as Partial<Entry>;
      // Sem a repetição, o lançamento sobrevive como avulso, com id próprio.
      const orphan = collection === 'entries' && seriesId && !lookup('series', seriesId);
      const mine = orphan ? { ...after, id: crypto.randomUUID(), seriesId: null, index: null } as Doc : after;
      differences.push({ part: i, theirs: null, fields: [], mine, kept: null });
      return;
    }
    const { conflicts, preferMine, preferTheirs } = merge(collection, base, after, theirs);
    if (conflicts.length) differences.push({ part: i, theirs, fields: conflicts, mine: preferMine, kept: preferTheirs });
    else if (!stored || !same(stored, preferMine)) writes.push({ collection, id, doc: preferMine });
  });
  if (!differences.length) return { writes };
  return {
    problem: {
      kind: deleted ? 'deleted' : 'edited', differences, canForce: true,
      message: deleted ? 'Isto foi apagado enquanto você alterava.' : EDITED,
    },
  };
}

/** A pessoa escolheu a versão dela. Se o servidor mudar de novo antes do envio, volta a perguntar. */
export function keepMine(change: Change, stored: Lookup): Change {
  const { problem, ...rest } = change;
  if (!problem) return change;
  const parts = change.parts.map((part, i): Part => {
    const d = problem.differences.find((x) => x.part === i);
    if (!d) return part;
    const id = d.mine?.id ?? part.id;
    // `theirs` pode ser só calculado; nesse caso não há documento a substituir.
    return { collection: part.collection, id, before: stored(part.collection, id) && d.theirs, after: d.mine, base: d.theirs };
  });
  return { ...rest, parts: [...parts, ...problem.extra ?? []], accepted: rest.accepted || problem.kind === 'check' };
}

/** Fica a versão do servidor. Devolve o que ainda resta enviar, se a pessoa mudou outros campos. */
export function keepTheirs(change: Change): Change | null {
  const { problem, ...rest } = change;
  const [d] = problem?.differences ?? [];
  if (problem?.kind !== 'edited' || change.parts.length !== 1 || !d?.kept || same(d.kept, d.theirs)) return null;
  return { ...rest, parts: [{ ...change.parts[0], before: d.theirs, base: d.theirs, after: d.kept }] };
}

export function applyWrites(db: Database, writes: Write[]): Database {
  const next = { ...db } as unknown as Record<string, Doc[]>;
  const byCollection = new Map<string, Map<string, Doc | null>>();
  for (const w of writes) {
    if (!byCollection.has(w.collection)) byCollection.set(w.collection, new Map());
    byCollection.get(w.collection)!.set(w.id, w.doc);
  }
  for (const [name, docs] of byCollection) {
    next[name] = [...next[name].filter((d) => !docs.has(d.id)), ...[...docs.values()].filter((d) => d !== null)];
  }
  return next as unknown as Database;
}
