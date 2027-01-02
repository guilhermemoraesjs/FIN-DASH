import type { CollectionName, Database, Doc, PersonId } from '../domain/types';

/** Aviso, visto por todos os aparelhos, de que uma restauração começou e ainda não terminou. */
export interface RestoreMarker {
  id: 'restore';
  by: PersonId;
  startedAt: string;
}

/** Leituras antes de gravações; tudo é gravado junto ou nada é. */
export interface Tx {
  get(collection: CollectionName, id: string): Promise<Doc | null>;
  /** `previous` é o que `get` devolveu. */
  write(collection: CollectionName, id: string, doc: Doc | null, previous: Doc | null): void;
  getMarker(): Promise<RestoreMarker | null>;
  setMarker(marker: RestoreMarker | null): void;
}

export interface RemoteEvents {
  /** Banco completo confirmado pelo servidor. */
  onData(db: Database, marker: RestoreMarker | null): void;
  onLive(live: boolean): void;
  /** As regras publicadas são anteriores a esta versão do app e não conhecem a coleção. */
  onLimited?(collection: string): void;
  /** A pessoa deixou de ter acesso. */
  onRevoked(): void;
}

export interface Remote {
  listen(events: RemoteEvents): () => void;
  /** Só funciona com internet. Repete sozinha se alguém gravar no meio. */
  transact<T>(run: (tx: Tx) => Promise<T>): Promise<T>;
  /** Lê tudo do servidor, sem passar por nenhuma cópia. */
  readAll(): Promise<Database>;
  /** O servidor recusou; tentar de novo não resolve. */
  isRefusal(error: unknown): boolean;
}
