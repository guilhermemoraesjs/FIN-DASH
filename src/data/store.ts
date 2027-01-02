import type { Change } from '../domain/merge';
import type { Database, Op } from '../domain/types';
import type { RestoreMarker } from './remote';
import type { RestorePlan } from './restore';

export type SyncState = 'synced' | 'saving' | 'offline';

export interface RestoreStatus {
  /** running = agora, neste aparelho; stopped = parou no meio aqui; elsewhere = parou em outro aparelho. */
  step: 'running' | 'stopped' | 'elsewhere';
  mode: 'apply' | 'undo';
  done: number;
  total: number;
  by: RestoreMarker['by'];
}

export interface Snapshot {
  /** O que a pessoa vê: servidor mais o que ela ainda não enviou. */
  db: Database;
  sync: SyncState;
  /** Alterações que só existem neste aparelho. */
  pending: number;
  /** Alterações que dependem de uma decisão. */
  problems: Change[];
  restore: RestoreStatus | null;
  /** O servidor ainda não aceita os campos novos (classificação, custos e metas de renda extra). */
  limited: boolean;
  /** O servidor ainda não aceita a lista de compras. */
  shoppingClosed: boolean;
}

export type RestoreOutcome =
  | { result: 'done' }
  /** Nada mudou: ou nada chegou a ser gravado, ou foi tudo desfeito. */
  | { result: 'undone'; reason: string; kept: number }
  /** Parou no meio e não deu para desfazer agora. */
  | { result: 'stopped'; reason: string };

/** Contrato de persistência usado pela interface. */
export interface Store {
  /** Se só há memória, fechar a página perde o que não foi enviado. */
  readonly durable: boolean;
  subscribe(onChange: (snapshot: Snapshot) => void, onError: (error: Error) => void): () => void;
  commit(change: Change): void;
  resolve(id: string, choice: 'mine' | 'theirs'): void;
  /** Compara com o servidor sem gravar nada. */
  planRestore(backup: Database): Promise<RestorePlan>;
  restore(plan: RestorePlan): Promise<RestoreOutcome>;
  /** Continua ou desfaz uma restauração que parou no meio neste aparelho. */
  finishRestore(mode: 'apply' | 'undo'): Promise<RestoreOutcome>;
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
