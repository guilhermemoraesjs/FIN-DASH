import type { Database, Op } from '../domain/types';

export type SyncState = 'synced' | 'saving' | 'offline';

/** Contrato de persistência. A interface não sabe se os dados estão no Firebase ou no aparelho. */
export interface Store {
  /** Chama `onData` com o banco completo a cada mudança, inclusive as feitas no outro aparelho. */
  subscribe(
    onData: (db: Database) => void,
    onSync: (state: SyncState) => void,
    onError: (error: Error) => void,
  ): () => void;
  /** Aplica tudo ou nada. */
  commit(ops: Op[]): Promise<void>;
}

export function applyOps(db: Database, ops: Op[]): Database {
  const next: Record<string, { id: string }[]> = { ...db };
  for (const op of ops) {
    const id = op.type === 'set' ? op.doc.id : op.id;
    const rest = next[op.collection].filter((d) => d.id !== id);
    next[op.collection] = op.type === 'set' ? [...rest, op.doc] : rest;
  }
  return next as unknown as Database;
}

