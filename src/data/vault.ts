import type { Change } from '../domain/merge';
import { emptyDatabase, type Database, type PersonId } from '../domain/types';
import type { RestoreJournal } from './restore';

/** De quem são os dados guardados neste aparelho. `session` muda a cada entrada. */
export interface Owner {
  uid: string;
  person: PersonId;
  session: string;
}

/** O que o aparelho guarda para funcionar sem internet. */
export interface Vault {
  /** false = nada sobrevive ao fechar a página. */
  readonly durable: boolean;
  owner(): Promise<Owner | null>;
  /** Assume o cofre; apaga antes o que for de outra conta. */
  open(uid: string, person: PersonId): Promise<void>;
  readDatabase(): Promise<Database | null>;
  saveDatabase(db: Database): Promise<void>;
  readChanges(): Promise<Change[]>;
  /** Troca `remove` por `put` de uma vez. */
  saveChanges(put: Change[], remove?: string[]): Promise<void>;
  readJournal(): Promise<RestoreJournal | null>;
  saveJournal(journal: RestoreJournal | null): Promise<void>;
  /** Apaga tudo. Gravações atrasadas, inclusive de outras abas, passam a ser recusadas. */
  wipe(): Promise<void>;
}

export class VaultClosed extends Error {
  constructor() {
    super('A sessão neste aparelho foi encerrada.');
  }
}

/** Só memória, para navegadores que não deixam guardar nada, como algumas janelas privadas. */
export function createMemoryVault(): Vault {
  let owner: Owner | null = null;
  let db: Database | null = null;
  let changes: Change[] = [];
  let journal: RestoreJournal | null = null;
  const guard = () => {
    if (!owner) throw new VaultClosed();
  };
  const wipe = () => {
    owner = db = journal = null;
    changes = [];
  };
  return {
    durable: false,
    owner: async () => owner,
    open: async (uid, person) => {
      if (owner?.uid !== uid) wipe();
      owner ??= { uid, person, session: crypto.randomUUID() };
    },
    readDatabase: async () => db,
    saveDatabase: async (next) => { guard(); db = next; },
    readChanges: async () => changes,
    saveChanges: async (put, remove = []) => {
      guard();
      const gone = new Set([...remove, ...put.map((c) => c.id)]);
      changes = [...changes.filter((c) => !gone.has(c.id)), ...put].sort(byTime);
    },
    readJournal: async () => journal,
    saveJournal: async (next) => { guard(); journal = next; },
    wipe: async () => wipe(),
  };
}

const byTime = (a: Change, b: Change) => a.at.localeCompare(b.at);
const NAME = 'fin-dash';
const STORES = ['meta', 'data', 'changes'];

const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export function createDeviceVault(): Vault {
  let opening: Promise<IDBDatabase> | null = null;
  let session: string | null = null;

  const connect = () => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('meta');
        request.result.createObjectStore('data');
        request.result.createObjectStore('changes', { keyPath: 'id' });
      };
      request.onsuccess = () => {
        request.result.onclose = request.result.onversionchange = () => {
          request.result.close();
          opening = null;
        };
        resolve(request.result);
      };
      request.onerror = () => { opening = null; reject(request.error); };
    });
    return opening;
  };

  /** Uma transação só: conferir o dono e gravar não podem ser separados por um "Sair". */
  async function write(run: (tx: IDBTransaction, owner: Owner | undefined) => void, anyOwner = false): Promise<void> {
    const tx = (await connect()).transaction(STORES, 'readwrite');
    const finished = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error ?? new VaultClosed());
    });
    finished.catch(() => {});
    const owner = await done(tx.objectStore('meta').get('owner') as IDBRequest<Owner | undefined>);
    if (!anyOwner && (!session || owner?.session !== session)) {
      tx.abort();
      throw new VaultClosed();
    }
    run(tx, owner);
    return finished;
  }
  const read = async <T>(store: string, key: string): Promise<T | null> =>
    (await done((await connect()).transaction(store).objectStore(store).get(key)) as T | undefined) ?? null;
  const clear = (tx: IDBTransaction) => STORES.forEach((s) => tx.objectStore(s).clear());

  return {
    durable: true,
    owner: () => read<Owner>('meta', 'owner'),
    open: (uid, person) => write((tx, owner) => {
      const mine = owner?.uid === uid;
      if (!mine) clear(tx);
      session = mine ? owner.session : crypto.randomUUID();
      tx.objectStore('meta').put({ uid, person, session } satisfies Owner, 'owner');
    }, true),
    readDatabase: async () => {
      const db = await read<Database>('data', 'database');
      return db && { ...emptyDatabase(), ...db };
    },
    saveDatabase: (db) => write((tx) => tx.objectStore('data').put(db, 'database')),
    readChanges: async () => {
      const all = await done((await connect()).transaction('changes').objectStore('changes').getAll()) as Change[];
      return all.sort(byTime);
    },
    saveChanges: (put, remove = []) => write((tx) => {
      const store = tx.objectStore('changes');
      remove.forEach((id) => store.delete(id));
      put.forEach((change) => store.put(change));
    }),
    readJournal: () => read<RestoreJournal>('meta', 'journal'),
    saveJournal: (journal) => write((tx) => {
      if (journal) tx.objectStore('meta').put(journal, 'journal');
      else tx.objectStore('meta').delete('journal');
    }),
    wipe: async () => {
      session = null;
      await write(clear, true);
    },
  };
}
