import type { CollectionName, Database, Doc, Revision, Series } from '../domain/types';
import { COLLECTIONS, emptyDatabase } from '../domain/types';

/**
 * No Firestore, cada revisão de uma repetição é um documento próprio, para que as regras
 * consigam validar todas por inteiro. No resto do app elas ficam dentro de `Series`.
 */
export const RAW_COLLECTIONS = [...COLLECTIONS, 'revisions'] as const;
/**
 * Coleções que as regras publicadas podem ainda não conhecer. A recusa delas não significa que a
 * pessoa perdeu o acesso: o app segue sem o que depende das regras novas.
 */
export const LATER_COLLECTIONS: readonly string[] = ['plans', 'purchases'];
export type RawCollection = CollectionName | 'revisions';
export interface RawDoc { id: string; [field: string]: unknown }
export interface RawWrite { collection: RawCollection; id: string; doc: RawDoc | null }

export const revisionId = (seriesId: string, from: number) => `${seriesId}__${from}`;

/** Documentos que representam `doc`; `previous` indica as revisões que deixam de existir. */
export function toRaw(collection: CollectionName, id: string, doc: Doc | null, previous: Doc | null): RawWrite[] {
  if (collection !== 'series') return [{ collection, id, doc: doc as unknown as RawDoc | null }];
  const next = doc as Series | null;
  const writes: RawWrite[] = [{ collection, id, doc: next && splitSeries(next) }];
  for (const r of next?.revisions ?? []) {
    writes.push({ collection: 'revisions', id: revisionId(id, r.from), doc: { ...r, id: revisionId(id, r.from), seriesId: id } });
  }
  for (const r of (previous as Series | null)?.revisions ?? []) {
    if (!next?.revisions.some((n) => n.from === r.from)) writes.push({ collection: 'revisions', id: revisionId(id, r.from), doc: null });
  }
  return writes;
}

const splitSeries = ({ revisions, ...series }: Series): RawDoc => ({ ...series, froms: revisions.map((r) => r.from) });

/** null enquanto faltar alguma revisão: as coleções não chegam todas no mesmo instante. */
export function joinSeries(raw: RawDoc, revision: (id: string) => RawDoc | null | undefined): Series | null {
  const { froms, ...series } = raw;
  const revisions: Revision[] = [];
  for (const from of froms as number[]) {
    const found = revision(revisionId(raw.id, from));
    if (!found) return null;
    const { id: _id, seriesId: _series, ...rest } = found;
    revisions.push(rest as unknown as Revision);
  }
  return { ...series, revisions } as unknown as Series;
}

/** `previous` cobre a repetição cujas revisões ainda estão a caminho. */
export function fromRaw(raw: Record<RawCollection, RawDoc[]>, previous?: Database): Database {
  const db = emptyDatabase() as unknown as Record<string, unknown[]>;
  const revisions = new Map(raw.revisions.map((r) => [r.id, r]));
  for (const name of COLLECTIONS) {
    db[name] = name !== 'series' ? raw[name] : raw.series
      .map((s) => joinSeries(s, (id) => revisions.get(id)) ?? previous?.series.find((p) => p.id === s.id))
      .filter((s) => s !== undefined);
  }
  return db as unknown as Database;
}
