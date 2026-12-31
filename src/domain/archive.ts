import type { Account, Card, Category, CollectionName, Doc, Goal } from './types';

/** Cadastros que o histórico usa: saem de uso, mas nunca são apagados. */
export type Archivable = Card | Account | Category | Goal;
export const ARCHIVABLE = ['cards', 'accounts', 'categories', 'goals'] as const satisfies readonly CollectionName[];
export type ArchivableCollection = (typeof ARCHIVABLE)[number];

export const isArchivable = (collection: CollectionName): collection is ArchivableCollection =>
  (ARCHIVABLE as readonly string[]).includes(collection);
export const isArchived = (doc: Archivable): boolean => ('archived' in doc ? doc.archived : !doc.active);
export const setArchived = <T extends Archivable | Doc>(doc: T, archived: boolean): T =>
  ('archived' in doc ? { ...doc, archived } : { ...doc, active: !archived });
