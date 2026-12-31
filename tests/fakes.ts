import type { Remote, RemoteEvents, RestoreMarker } from '../src/data/remote';
import { SyncStore } from '../src/data/sync';
import type { Snapshot } from '../src/data/store';
import { createMemoryVault, type Vault } from '../src/data/vault';
import { Ledger } from '../src/domain/ledger';
import { applyWrites, invert, lookupIn, toChange, type Change, type Write } from '../src/domain/merge';
import { emptyDatabase, type Database, type Op, type PersonId } from '../src/domain/types';
import { card, TODAY } from './helpers';

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** Servidor com a mesma promessa do Firestore: transação otimista, tudo ou nada, repetida se algo mudar no meio. */
export class FakeServer {
  db: Database;
  marker: RestoreMarker | null = null;
  version = 0;
  commits = 0;
  listeners = new Set<() => void>();
  constructor(base: Partial<Database> = {}) {
    this.db = { ...emptyDatabase(), cards: [card], ...base };
  }
  apply(writes: Write[], marker = this.marker) {
    this.db = applyWrites(this.db, writes);
    this.marker = marker;
    this.version++;
    this.commits++;
    this.listeners.forEach((l) => l());
  }
}

export class Device {
  online = true;
  /** Troque para simular falhas: 'before' = não chegou; 'after' = gravou, mas a resposta se perdeu; 'refuse' = regras. */
  fail: (commit: number) => 'before' | 'after' | 'refuse' | null = () => null;
  commits = 0;
  store!: SyncStore;
  seen!: Snapshot;
  errors: string[] = [];
  private events: RemoteEvents | null = null;
  private close = () => {};

  constructor(readonly server: FakeServer, readonly me: PersonId, public vault: Vault = createMemoryVault()) {}

  private notify = () => {
    if (!this.online || !this.events) return;
    this.events.onData(this.server.db, this.server.marker);
    this.events.onLive(true);
  };

  private remote: Remote = {
    listen: (events) => {
      this.events = events;
      this.server.listeners.add(this.notify);
      this.notify();
      return () => {
        this.events = null;
        this.server.listeners.delete(this.notify);
      };
    },
    transact: async (run) => {
      for (;;) {
        if (!this.online) throw new Error('unavailable');
        const start = this.server.version;
        const lookup = lookupIn(this.server.db);
        const writes: Write[] = [];
        let marker = this.server.marker;
        const result = await run({
          get: async (c, id) => { await tick(); return lookup(c, id); },
          write: (collection, id, doc) => { writes.push({ collection, id, doc }); },
          getMarker: async () => this.server.marker,
          setMarker: (m) => { marker = m; },
        });
        await tick();
        if (!this.online) throw new Error('unavailable');
        if (this.server.version !== start) continue;
        if (writes.length || marker !== this.server.marker) {
          const failure = this.fail(this.commits++);
          if (failure === 'before') throw new Error('unavailable');
          if (failure === 'refuse') throw Object.assign(new Error('refused'), { refused: true });
          this.server.apply(writes, marker);
          if (failure === 'after') throw new Error('unavailable');
        }
        return result;
      }
    },
    readAll: async () => {
      await tick();
      if (!this.online) throw new Error('unavailable');
      return this.server.db;
    },
    isRefusal: (e) => Boolean((e as { refused?: boolean }).refused),
  };

  /** Abre o app. Chamar de novo simula fechar e reabrir, com o que ficou no aparelho. */
  async open() {
    this.close();
    if (!await this.vault.owner()) await this.vault.open(this.me, this.me);
    const vault = { ...this.vault, durable: true };
    this.store = new SyncStore({ remote: this.remote, vault, me: this.me, today: () => TODAY, online: () => this.online, retryDelay: 5 });
    this.close = this.store.subscribe((s) => { this.seen = s; }, (e) => this.errors.push(e.message));
    await tick(5);
    return this;
  }
  get ledger() {
    return new Ledger(this.seen.db, TODAY);
  }
  run(action: (l: Ledger) => Op[], seen = this.ledger): Change {
    const change = toChange(seen.db, action(seen), 'teste');
    this.store.commit(change);
    return change;
  }
  undo(change: Change) {
    this.store.commit(invert(change));
  }
  disconnect() {
    this.online = false;
    this.events?.onLive(false);
  }
  async connect() {
    this.online = true;
    this.notify();
    await this.idle();
  }
  async idle() {
    for (let i = 0; i < 400; i++) {
      await this.store.flush();
      if (!this.online || this.seen.pending === this.seen.problems.length) break;
      await tick(2);
    }
    await tick(2);
  }
}

export async function pair(base: Partial<Database> = {}) {
  const server = new FakeServer(base);
  const [gui, tati] = await Promise.all([new Device(server, 'gui').open(), new Device(server, 'tati').open()]);
  return { server, gui, tati, settle: async () => { await gui.idle(); await tati.idle(); await gui.idle(); } };
}
