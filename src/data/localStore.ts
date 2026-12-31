import { emptyDatabase, type Database } from '../domain/types';
import type { Remote, RestoreMarker } from './remote';
import { applyWrites, lookupIn, type Write } from '../domain/merge';

const KEY = 'fin-dash:local';

/** Só para desenvolvimento e testes pela interface (VITE_STORE=local): um "servidor" neste navegador. */
export function createLocalRemote(): Remote {
  let db: Database = { ...emptyDatabase(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  let marker: RestoreMarker | null = null;
  let changed: () => void = () => {};
  return {
    listen({ onData, onLive }) {
      changed = () => onData(db, marker);
      changed();
      onLive(true);
      return () => { changed = () => {}; };
    },
    async transact(run) {
      const writes: Write[] = [];
      const lookup = lookupIn(db);
      let nextMarker = marker;
      const result = await run({
        get: async (collection, id) => lookup(collection, id),
        write: (collection, id, doc) => { writes.push({ collection, id, doc }); },
        getMarker: async () => marker,
        setMarker: (m) => { nextMarker = m; },
      });
      db = applyWrites(db, writes);
      marker = nextMarker;
      localStorage.setItem(KEY, JSON.stringify(db));
      changed();
      return result;
    },
    readAll: async () => db,
    isRefusal: () => false,
  };
}
