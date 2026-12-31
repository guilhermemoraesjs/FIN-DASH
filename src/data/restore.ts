import { lookupIn, same, type Part } from '../domain/merge';
import { COLLECTIONS, type CollectionName, type Database, type Doc, type PersonId, type Series } from '../domain/types';

/** Registro do andamento, gravado no aparelho antes de cada passo. */
export interface RestoreJournal {
  by: PersonId;
  startedAt: string;
  lots: Part[][];
  /** Lotes já confirmados. */
  done: number;
  mode: 'apply' | 'undo';
}

export interface RestorePlan {
  parts: Part[];
  created: number;
  updated: number;
  unchanged: number;
  /** Só existem no app; a restauração não mexe neles. */
  untouched: number;
}

/** Cadastros antes de quem depende deles. */
const ORDER: CollectionName[] = ['categories', 'accounts', 'cards', 'goals', 'series', 'entries', 'payments', 'contributions'];

export function planRestore(current: Database, backup: Database): RestorePlan {
  const lookup = lookupIn(current);
  const plan: RestorePlan = { parts: [], created: 0, updated: 0, unchanged: 0, untouched: 0 };
  let known = 0;
  for (const collection of ORDER) {
    for (const doc of backup[collection] as Doc[]) {
      const before = lookup(collection, doc.id);
      if (before) known++;
      if (before && same(before, doc)) plan.unchanged++;
      else {
        plan[before ? 'updated' : 'created']++;
        plan.parts.push({ collection, id: doc.id, before, base: before, after: doc });
      }
    }
  }
  plan.untouched = COLLECTIONS.reduce((n, c) => n + current[c].length, 0) - known;
  return plan;
}

/** O Firestore limita, por lote, os documentos gravados e os consultados pelas regras. */
const MAX_WRITES = 400;
const MAX_REFS = 12;

const refsOf = (part: Part): string[] => {
  const doc = part.after as unknown as Record<string, unknown> | null;
  const holders = part.collection === 'series' ? (doc as unknown as Series | null)?.revisions ?? [] : [doc];
  return (holders as Record<string, unknown>[]).flatMap((d) => ['cardId', 'accountId', 'goalId']
    .filter((f) => d?.[f]).map((f) => `${f}/${d[f]}`));
};
const weightOf = (part: Part) => 1 + Math.max(...[part.before, part.after]
  .map((d) => (part.collection === 'series' ? (d as Series | null)?.revisions.length ?? 0 : 0))) * 2;

/** Cabendo em um lote, a restauração inteira é atômica. */
export function packLots(parts: Part[]): Part[][] {
  const lots: Part[][] = [];
  let weight = Infinity;
  let refs = new Set<string>();
  for (const part of parts) {
    const own = weightOf(part);
    const joined = new Set([...refs, ...refsOf(part)]);
    if (weight + own > MAX_WRITES || joined.size > MAX_REFS) {
      lots.push([]);
      weight = 0;
      refs = new Set(refsOf(part));
    } else refs = joined;
    lots[lots.length - 1].push(part);
    weight += own;
  }
  return lots;
}
