import { checkChange, needsCheck } from '../domain/check';
import type { ISODate } from '../domain/dates';
import {
  applyWrites, keepMine, keepTheirs, lookupIn, mergeChange, pathOf, same, type Change, type Lookup, type Part, type Problem, type Write,
} from '../domain/merge';
import { twinOf } from '../domain/linked';
import type { CollectionName, Database, Doc, Entry, PersonId } from '../domain/types';
import type { Remote, RestoreMarker, Tx } from './remote';
import { isArchivable } from '../domain/archive';
import { keptOnUndo, packLots, planRestore, type RestoreJournal, type RestorePlan } from './restore';
import type { RestoreOutcome, Snapshot, Store, SyncState } from './store';
import { VaultClosed, type Vault } from './vault';

export interface SyncOptions {
  remote: Remote;
  vault: Vault;
  me: PersonId;
  today(): ISODate;
  onRevoked?(): void;
  /** Uma aba por vez envia ou restaura. */
  lock?<T>(run: () => Promise<T>): Promise<T>;
  /** Avisa as outras abas de que a fila mudou. */
  announce?(): void;
  online?(): boolean;
  /** Espera entre tentativas, em ms. */
  retryDelay?: number;
}

/** Tempo máximo em que o que acabou de ser gravado vale mais que o retrato recebido. */
const ECHO_MS = 5000;
const RESTORE_TRIES = 3;
class Stale extends Error {}

/**
 * Toda alteração entra numa fila guardada no aparelho e só sai dela depois que uma transação,
 * no servidor, compara o que a pessoa via com o que existe lá. Nada é sobrescrito sem aviso.
 */
export class SyncStore implements Store {
  readonly durable: boolean;
  private server: Database | null = null;
  private marker: RestoreMarker | null = null;
  private queue: Change[] = [];
  /** Ainda não guardadas no aparelho (gravando, ou sem espaço). */
  private unsaved = new Set<string>();
  private journal: RestoreJournal | null = null;
  /** Gravado por nós, mas ainda não refletido no retrato do servidor. */
  private echoes = new Map<string, Write & { previous: Doc | null; until: number }>();
  private live = false;
  private limited = false;
  private shoppingClosed = false;
  private closed = false;
  private restoring = false;
  private sending: Promise<void> | null = null;
  private again = false;
  private failures = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private saving: ReturnType<typeof setTimeout> | undefined;
  private stop: (() => void) | null = null;
  private onChange: (snapshot: Snapshot) => void = () => {};
  private onError: (error: Error) => void = () => {};
  /** A fila guardada precisa ser lida antes do primeiro envio. */
  private readonly ready: Promise<void>;

  constructor(private readonly options: SyncOptions) {
    this.durable = options.vault.durable;
    this.ready = this.load();
  }

  private async load() {
    const { vault } = this.options;
    const [db, changes, journal] = await Promise.all([vault.readDatabase(), vault.readChanges(), vault.readJournal()]);
    this.server ??= db;
    this.queue = [...changes, ...this.queue.filter((c) => !changes.some((s) => s.id === c.id))];
    this.journal = journal;
    this.publish();
  }

  subscribe(onChange: (snapshot: Snapshot) => void, onError: (error: Error) => void) {
    this.onChange = onChange;
    this.onError = onError;
    this.ready.catch(() => onError(new Error('Não foi possível ler os dados guardados neste aparelho.')));
    this.stop = this.options.remote.listen({
      onData: (db, marker) => {
        if (this.closed) return;
        this.server = db;
        this.marker = marker;
        this.publish();
        clearTimeout(this.saving);
        this.saving = setTimeout(() => this.keep(() => this.options.vault.saveDatabase(this.confirmed())), 300);
      },
      onLive: (live) => {
        if (live && !this.live) {
          this.failures = 0;
          void this.flush();
        }
        this.live = live;
        this.publish();
      },
      onLimited: (collection) => {
        if (collection === 'purchases') this.shoppingClosed = true;
        else this.limited = true;
        this.publish();
      },
      onRevoked: () => {
        this.close();
        this.options.onRevoked?.();
      },
    });
    const wake = () => {
      this.publish();
      void this.flush();
    };
    if (typeof window !== 'undefined') ['online', 'offline'].forEach((e) => window.addEventListener(e, wake));
    this.publish();
    return () => {
      if (typeof window !== 'undefined') ['online', 'offline'].forEach((e) => window.removeEventListener(e, wake));
      this.stop?.();
      this.stop = null;
      this.onChange = () => {};
      clearTimeout(this.retry);
    };
  }

  /** Para tudo. Chamado antes de apagar o cofre. */
  close() {
    this.closed = true;
    this.stop?.();
    this.stop = null;
    clearTimeout(this.retry);
    clearTimeout(this.saving);
    this.onChange = () => {};
  }

  /** Falha ao guardar no aparelho não pode passar em silêncio: a pessoa pode fechar o app. */
  private keep(save: () => Promise<void>): Promise<void> {
    if (this.closed) return Promise.resolve();
    return save().catch((error) => {
      if (error instanceof VaultClosed || this.closed) return;
      this.onError(new Error('Sem espaço para guardar neste aparelho. Mantenha o app aberto até tudo ser enviado.'));
    });
  }

  private publish() {
    if (this.closed || !this.server) return;
    const now = Date.now();
    const lookup = lookupIn(this.server);
    for (const [path, echo] of this.echoes) {
      // O retrato já trouxe outra coisa: a nossa gravação ou uma ainda mais nova.
      if (echo.until < now || !same(lookup(echo.collection, echo.id), echo.previous)) this.echoes.delete(path);
    }
    let db = this.confirmed();
    for (const change of this.queue) {
      if (change.problem) continue;
      const merged = mergeChange(change, lookupIn(db));
      if (!merged.problem) db = applyWrites(db, merged.writes);
    }
    const waiting = this.queue.filter((c) => !c.problem).length;
    const online = this.live && (this.options.online?.() ?? true);
    const sync: SyncState = !online ? 'offline' : waiting ? 'saving' : 'synced';
    this.onChange({
      db, sync, pending: this.queue.length, problems: this.queue.filter((c) => c.problem), restore: this.restoreStatus(), limited: this.limited,
      shoppingClosed: this.shoppingClosed,
    });
  }

  private confirmed(): Database {
    return this.echoes.size ? applyWrites(this.server!, [...this.echoes.values()]) : this.server!;
  }

  private restoreStatus(): Snapshot['restore'] {
    if (this.journal) {
      const { by, done, lots, mode } = this.journal;
      return { step: this.restoring ? 'running' : 'stopped', by, done, total: lots.length, mode };
    }
    return this.marker ? { step: 'elsewhere', by: this.marker.by, done: 0, total: 0, mode: 'apply' } : null;
  }

  commit(change: Change) {
    if (!change.parts.length || this.closed) return;
    this.queue.push(change);
    this.unsaved.add(change.id);
    this.publish();
    void this.store([change]).then(() => this.flush());
  }

  private async store(put: Change[], remove: string[] = []) {
    await this.keep(async () => {
      await this.options.vault.saveChanges(put, remove);
      put.forEach((c) => this.unsaved.delete(c.id));
    });
    this.options.announce?.();
  }

  /** O cofre é a verdade sobre a fila, exceto para o que ainda não chegou nele. */
  private async syncQueue() {
    const stored = await this.options.vault.readChanges();
    this.queue = [...stored, ...this.queue.filter((c) => this.unsaved.has(c.id) && !stored.some((s) => s.id === c.id))];
  }

  /** Outra aba mexeu na fila. */
  async reload() {
    if (!this.durable || this.closed) return;
    await this.syncQueue();
    const journal = await this.options.vault.readJournal();
    if (!this.restoring) this.journal = journal;
    this.publish();
  }

  resolve(id: string, choice: 'mine' | 'theirs') {
    const i = this.queue.findIndex((c) => c.id === id);
    if (i < 0) return;
    const next = choice === 'mine' ? keepMine(this.queue[i], lookupIn(this.confirmed())) : keepTheirs(this.queue[i]);
    if (next) this.queue[i] = next;
    else this.queue.splice(i, 1);
    this.publish();
    void this.store(next ? [next] : [], next ? [] : [id]).then(() => this.flush());
  }

  /** Envia o que puder. Pode ser chamada a qualquer momento. */
  flush(): Promise<void> {
    if (this.sending) {
      this.again = true;
      return this.sending;
    }
    this.sending = this.ready
      .then(() => (this.options.lock ?? ((run) => run()))(() => this.drain()))
      .catch(() => this.later())
      .finally(() => {
        this.sending = null;
        if (this.again) {
          this.again = false;
          void this.flush();
        }
      });
    return this.sending;
  }

  private later() {
    clearTimeout(this.retry);
    if (this.closed || !this.stop) return;
    const delay = (this.options.retryDelay ?? 5000) * 2 ** Math.min(this.failures++, 4);
    this.retry = setTimeout(() => void this.flush(), delay);
  }

  private async drain() {
    if (this.closed || this.restoring || !(this.options.online?.() ?? true)) return;
    // Outra aba pode ter enviado enquanto esta esperava a vez.
    await this.syncQueue();
    const held = new Set<string>();
    for (const change of [...this.queue]) {
      if (this.closed || this.restoring) return;
      // O que vem depois, no mesmo registro, espera a decisão sobre o que veio antes.
      if (change.problem || change.parts.some((p) => held.has(pathOf(p)))) {
        change.parts.forEach((p) => held.add(pathOf(p)));
        continue;
      }
      const problem = await this.send(change);
      if (this.closed) return;
      const i = this.queue.findIndex((c) => c.id === change.id);
      if (i < 0) continue;
      if (problem) {
        this.queue[i] = { ...change, problem };
        change.parts.forEach((p) => held.add(pathOf(p)));
        await this.store([this.queue[i]]);
      } else {
        this.queue.splice(i, 1);
        await this.store([], [change.id]);
      }
      this.failures = 0;
      this.publish();
    }
  }

  private async send(change: Change): Promise<Problem | null> {
    const { remote } = this.options;
    try {
      if (needsCheck(change)) {
        const problem = checkChange(change, await remote.readAll(), this.options.today());
        if (problem) return problem;
      }
      const result = await remote.transact(async (tx) => {
        const lookup = await readParts(tx, change.parts);
        const merged = mergeChange(change, lookup);
        if (merged.problem) return merged.problem;
        for (const w of merged.writes) tx.write(w.collection, w.id, w.doc, lookup(w.collection, w.id));
        return merged.writes.map((w) => ({ ...w, previous: lookup(w.collection, w.id) }));
      });
      if (!Array.isArray(result)) return result;
      this.remember(result);
      return null;
    } catch (error) {
      if (!remote.isRefusal(error)) throw error;
      return {
        kind: 'rejected', differences: [], canForce: true,
        message: 'O servidor recusou esta alteração. O cartão, a conta, a categoria ou a meta pode não existir mais.',
      };
    }
  }

  private remember(writes: (Write & { previous: Doc | null })[]) {
    const until = Date.now() + ECHO_MS;
    for (const w of writes) this.echoes.set(pathOf(w), { ...w, until });
    setTimeout(() => this.publish(), ECHO_MS + 50);
  }

  async planRestore(backup: Database): Promise<RestorePlan> {
    if (!this.durable) throw new Error('A restauração precisa guardar o andamento, e este navegador não permite. Tente fora da janela privada.');
    const noNetwork = new Error('A restauração precisa de internet. Confira a conexão e tente de novo.');
    if (!(this.options.online?.() ?? true)) throw noNetwork;
    if (this.queue.length) throw new Error('Ainda há alterações não enviadas. Espere o envio ou resolva as pendências antes.');
    if (this.journal) throw new Error('Há uma restauração que parou no meio. Termine ou desfaça essa primeiro.');
    // Ler tudo do servidor é a prova de que há conexão; o estado da escuta oscila depois de lotes grandes.
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(noNetwork), 20000));
    return planRestore(await Promise.race([this.options.remote.readAll(), timeout]).catch(() => { throw noNetwork; }), backup);
  }

  async restore(plan: RestorePlan): Promise<RestoreOutcome> {
    if (this.journal || this.restoring) throw new Error('Já existe uma restauração em andamento.');
    const lots = packLots(plan.parts);
    // Nada a gravar, mas pode haver o aviso de uma restauração que parou em outro aparelho.
    if (!lots.length) lots.push([]);
    const journal: RestoreJournal = { by: this.options.me, startedAt: new Date().toISOString(), lots, done: 0, mode: 'apply' };
    return this.runRestore(journal);
  }

  async finishRestore(mode: 'apply' | 'undo'): Promise<RestoreOutcome> {
    if (!this.journal || this.restoring) throw new Error('Não há restauração para terminar.');
    return this.runRestore({ ...this.journal, mode });
  }

  private async runRestore(journal: RestoreJournal): Promise<RestoreOutcome> {
    this.restoring = true;
    try {
      return await (this.options.lock ?? ((run) => run()))(async () => {
        await this.sendingIdle();
        try {
          await this.track(journal);
        } catch (error) {
          if (journal.done === 0 && journal.mode === 'apply') this.journal = null; // Nada foi enviado ainda.
          throw error;
        }
        if (journal.mode === 'undo') return this.undoRestore(journal, 'Você pediu para desfazer.');
        try {
          for (let current = journal; current.done < current.lots.length;) {
            await this.persistently(() => this.applyLot(current));
            current = { ...current, done: current.done + 1 };
            await this.track(current);
          }
        } catch (error) {
          return this.undoRestore(this.journal!, reasonOf(error, this.options.remote));
        }
        await this.track(null).catch(() => {}); // Já está tudo no servidor; repetir é inofensivo.
        return { result: 'done' };
      });
    } finally {
      this.restoring = false;
      this.publish();
      void this.flush();
    }
  }

  private async sendingIdle() {
    // `drain` não começa durante uma restauração; só falta esperar a que já estava em curso.
    if (!this.options.lock) await this.sending;
  }

  /** O andamento precisa estar guardado antes do passo seguinte; sem isso, a restauração não avança. */
  private async track(journal: RestoreJournal | null) {
    this.journal = journal;
    await this.options.vault.saveJournal(journal);
    this.publish();
    this.options.announce?.();
  }

  private async persistently(run: () => Promise<void>) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await run();
      } catch (error) {
        if (error instanceof Stale || this.options.remote.isRefusal(error) || attempt >= RESTORE_TRIES) throw error;
        await new Promise((r) => setTimeout(r, (this.options.retryDelay ?? 5000) / 5 * attempt));
      }
    }
  }

  private applyLot({ lots, done, by, startedAt }: RestoreJournal) {
    return this.options.remote.transact(async (tx) => {
      const lot = lots[done];
      const [lookup, marker] = await Promise.all([readParts(tx, lot), tx.getMarker()]);
      for (const part of lot) {
        const stored = lookup(part.collection, part.id);
        if (same(stored, part.after)) continue; // Lote confirmado cuja resposta se perdeu.
        if (!same(stored, part.before)) throw new Stale();
        tx.write(part.collection, part.id, part.after, stored);
      }
      // O aviso nasce com o primeiro lote e some com o último: existe só enquanto falta algo.
      if (done === lots.length - 1) {
        if (marker) tx.setMarker(null);
      } else if (!marker) tx.setMarker({ id: 'restore', by, startedAt });
    });
  }

  private async undoRestore(journal: RestoreJournal, reason: string): Promise<RestoreOutcome> {
    let kept = 0;
    try {
      // Desfazer vale mais que registrar o andamento: segue mesmo se o aparelho não conseguir guardar.
      const track = (next: RestoreJournal | null) => this.track(next).catch(() => {});
      await track({ ...journal, mode: 'undo' });
      const inUse = keptOnUndo(await this.options.remote.readAll(), journal.lots.flat());
      // As regras só deixam remover um cadastro enquanto o aviso de restauração existe.
      if (journal.lots.flat().some((p) => !p.before && isArchivable(p.collection))) {
        await this.persistently(() => this.options.remote.transact(async (tx) => {
          if (!await tx.getMarker()) tx.setMarker({ id: 'restore', by: journal.by, startedAt: journal.startedAt });
        }));
      }
      // Inclui o lote que falhou: a gravação pode ter chegado mesmo com erro na resposta.
      for (let i = Math.min(journal.done, journal.lots.length - 1); i >= 0; i--) {
        await this.persistently(async () => {
          kept += await this.undoLot(journal.lots[i], i === 0, inUse);
        });
        await track({ ...journal, mode: 'undo', done: Math.max(0, i - 1) });
      }
      await track(null);
      return { result: 'undone', reason, kept };
    } catch {
      return { result: 'stopped', reason };
    }
  }

  /** Volta ao que era. O que a outra pessoa mudou depois disso fica como está. */
  private undoLot(lot: Part[], last: boolean, inUse: Set<string>): Promise<number> {
    return this.options.remote.transact(async (tx) => {
      const [lookup, marker] = await Promise.all([readParts(tx, lot), tx.getMarker()]);
      let kept = 0;
      for (const part of [...lot].reverse()) {
        const stored = lookup(part.collection, part.id);
        if (same(stored, part.before)) continue;
        if (same(stored, part.after) && !inUse.has(pathOf(part))) tx.write(part.collection, part.id, part.before, stored);
        else kept++;
      }
      if (last && marker) tx.setMarker(null);
      return kept;
    });
  }
}

const reasonOf = (error: unknown, remote: Remote) =>
  error instanceof Stale ? 'Algo foi alterado no app durante a restauração.'
    : remote.isRefusal(error) ? 'O servidor recusou parte dos registros.'
      : 'A conexão falhou.';

/** Lê os documentos da alteração, as repetições de que eles dependem e onde mais a despesa de uma compra poderia estar. */
async function readParts(tx: Tx, parts: Part[]): Promise<Lookup> {
  const wanted = new Map<string, { collection: CollectionName; id: string }>();
  for (const part of parts) {
    wanted.set(pathOf(part), part);
    const seriesId = part.collection === 'entries' ? (part.after as Entry | null)?.seriesId : null;
    if (seriesId) wanted.set(`series/${seriesId}`, { collection: 'series', id: seriesId });
    const twin = twinOf(part);
    if (twin) wanted.set(pathOf(twin), twin);
  }
  const docs = new Map(await Promise.all([...wanted].map(async ([path, w]) => [path, await tx.get(w.collection, w.id)] as const)));
  return (collection, id) => docs.get(`${collection}/${id}`) ?? null;
}
