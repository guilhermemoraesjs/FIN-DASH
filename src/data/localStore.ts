import { emptyDatabase, type Database, type Op } from '../domain/types';
import { applyOps, type Store } from './store';

const KEY = 'fin-dash:local';

/** Só para desenvolvimento e testes de ponta a ponta (VITE_STORE=local). */
export function createLocalStore(): Store {
  let db: Database = { ...emptyDatabase(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  let notify: (db: Database) => void = () => {};
  return {
    subscribe(onData, onSync) {
      notify = onData;
      onData(db);
      onSync('synced');
      return () => {
        notify = () => {};
      };
    },
    async commit(ops: Op[]) {
      db = applyOps(db, ops);
      localStorage.setItem(KEY, JSON.stringify(db));
      notify(db);
    },
  };
}
