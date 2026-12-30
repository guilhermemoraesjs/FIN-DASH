import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Store, SyncState } from '../data/store';
import { monthOf, today as currentDay, type Month } from '../domain/dates';
import { Ledger } from '../domain/ledger';
import { COLLECTIONS, type Database, type EntryKind, type Occurrence, type Op, type PersonId } from '../domain/types';

export type EditorRequest =
  | { mode: 'new'; kind: EntryKind; cardId?: string }
  | { mode: 'edit'; item: Occurrence };

interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'error';
  undo?: Op[];
}

interface AppState {
  ledger: Ledger;
  today: string;
  month: Month;
  setMonth(month: Month): void;
  me: PersonId;
  sync: SyncState;
  /**
   * Executa um comando do domínio. Erros de validação viram aviso na tela.
   * Retorna false quando nada foi gravado.
   */
  run(action: () => Op[], message?: string): boolean;
  notify(text: string, tone?: Toast['tone']): void;
  toast: Toast | null;
  undo(): void;
  dismissToast(): void;
  editor: EditorRequest | null;
  openEditor(request: EditorRequest): void;
  closeEditor(): void;
  logout?: () => void;
}

const Context = createContext<AppState | null>(null);

export function useApp(): AppState {
  const value = useContext(Context);
  if (!value) throw new Error('useApp fora do AppProvider');
  return value;
}

/** Operações que devolvem o banco ao que era antes. */
function inverse(db: Database, ops: Op[]): Op[] {
  const seen = new Set<string>();
  return ops.flatMap((op): Op[] => {
    const id = op.type === 'set' ? op.doc.id : op.id;
    const key = `${op.collection}/${id}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const before = db[op.collection].find((d) => d.id === id);
    if (before) return [{ type: 'set', collection: op.collection, doc: before } as Op];
    return op.type === 'set' ? [{ type: 'delete', collection: op.collection, id }] : [];
  });
}

/** A data vira sozinha se o app ficar aberto de um dia para o outro. */
function useToday(): string {
  const [day, setDay] = useState(currentDay);
  useEffect(() => {
    const check = () => setDay(currentDay());
    const timer = setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return day;
}

export function AppProvider(props: {
  store: Store;
  me: PersonId;
  logout?: () => void;
  loading: ReactNode;
  children: ReactNode;
}) {
  const { store, me, logout } = props;
  const today = useToday();
  const [db, setDb] = useState<Database | null>(null);
  const [sync, setSync] = useState<SyncState>('synced');
  const [month, setMonth] = useState<Month>(() => monthOf(currentDay()));
  const [toast, setToast] = useState<Toast | null>(null);
  const [editor, setEditor] = useState<EditorRequest | null>(null);
  const toastId = useRef(0);

  const notify = useCallback((text: string, tone: Toast['tone'] = 'ok', undo?: Op[]) => {
    toastId.current += 1;
    setToast({ id: toastId.current, text, tone, undo });
  }, []);

  useEffect(
    () => store.subscribe(setDb, setSync, (error) => notify(error.message, 'error')),
    [store, notify],
  );
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo ? 7000 : 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const ledger = useMemo(() => (db ? new Ledger(db, today) : null), [db, today]);

  const value = useMemo<AppState | null>(() => {
    if (!db || !ledger) return null;
    return {
      ledger, today, month, setMonth, me, sync, toast, editor, logout,
      run(action, message) {
        try {
          const ops = action();
          const undo = inverse(db, ops);
          void store.commit(ops).catch((e: Error) => notify(e.message, 'error'));
          if (message) notify(message, 'ok', undo);
          return true;
        } catch (error) {
          notify((error as Error).message, 'error');
          return false;
        }
      },
      notify: (text, tone) => notify(text, tone),
      undo() {
        if (toast?.undo) void store.commit(toast.undo);
        setToast(null);
      },
      dismissToast: () => setToast(null),
      openEditor: setEditor,
      closeEditor: () => setEditor(null),
    };
  }, [db, ledger, today, month, me, sync, toast, editor, logout, store, notify]);

  if (!value) return <>{props.loading}</>;
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}

export const isEmpty = (db: Database) => COLLECTIONS.every((name) => db[name].length === 0);
