import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CURRENT, hasNews } from '../domain/releases';
import { BUILD, readSeen, saveSeen } from './build';
import type { Snapshot, Store } from '../data/store';
import type { EntryDraft } from '../domain/commands';
import { monthOf, today as currentDay, type Month } from '../domain/dates';
import { Ledger } from '../domain/ledger';
import { invert, toChange, type Change } from '../domain/merge';
import { invalidField } from '../domain/schema';
import { COLLECTIONS, type Database, type EntryKind, type Occurrence, type Op, type PersonId, type Purchase } from '../domain/types';

/**
 * `quick`: formulário curto de dia de Uber (entrada) ou de abastecimento (despesa).
 * `purchase`: item de compra que passa a comprado quando, e só quando, a despesa é salva.
 */
export type EditorRequest =
  | { mode: 'new'; kind: EntryKind; cardId?: string; preset?: Partial<EntryDraft>; quick?: boolean; purchase?: Purchase }
  | { mode: 'edit'; item: Occurrence; quick?: boolean };

interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'error';
  undo?: Change;
}

interface AppState {
  ledger: Ledger;
  today: string;
  month: Month;
  setMonth(month: Month): void;
  me: PersonId;
  store: Store;
  /** Envio, conflitos e restauração. */
  status: Omit<Snapshot, 'db'>;
  /**
   * Executa um comando do domínio. Erros de validação viram aviso na tela.
   * `seen` é o que a pessoa via ao decidir. Formulários passam o retrato de quando abriram:
   * sem isso, salvar apagaria em silêncio o que o outro mudou enquanto o painel estava aberto.
   * Retorna false quando nada foi gravado.
   */
  run(action: () => Op[], message?: string, seen?: Ledger): boolean;
  notify(text: string, tone?: Toast['tone']): void;
  toast: Toast | null;
  undo(): void;
  dismissToast(): void;
  editor: EditorRequest | null;
  openEditor(request: EditorRequest): void;
  closeEditor(): void;
  /** Há versão publicada cujas novidades esta pessoa ainda não abriu neste aparelho. */
  news: boolean;
  markSeen(): void;
  logout?: () => void;
}

const Context = createContext<AppState | null>(null);

export function useApp(): AppState {
  const value = useContext(Context);
  if (!value) throw new Error('useApp fora do AppProvider');
  return value;
}

/** A data vira sozinha se o app ficar aberto de um dia para o outro. */
function useToday(): string {
  const [day, setDay] = useState(currentDay);
  useEffect(() => {
    // Com um painel aberto, espera: a troca de mês não pode levar o que está sendo digitado.
    const check = () => { if (!document.querySelector('dialog[open]')) setDay(currentDay()); };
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
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const db = snapshot?.db;
  const [month, setMonth] = useState<Month>(() => monthOf(today));
  // Na virada do mês, quem estava no mês atual continua nele. Quem consultava outro não é interrompido.
  const [current, setCurrent] = useState(monthOf(today));
  if (monthOf(today) !== current) {
    setCurrent(monthOf(today));
    if (month === current) setMonth(monthOf(today));
  }
  const [toast, setToast] = useState<Toast | null>(null);
  const [editor, setEditor] = useState<EditorRequest | null>(null);
  const [seen, setSeen] = useState(() => readSeen(me));
  const markSeen = useCallback(() => {
    saveSeen(me, CURRENT.version);
    setSeen(CURRENT.version);
  }, [me]);
  const news = hasNews(BUILD.stage, CURRENT.version, seen);
  const toastId = useRef(0);

  const notify = useCallback((text: string, tone: Toast['tone'] = 'ok', undo?: Change) => {
    toastId.current += 1;
    setToast({ id: toastId.current, text, tone, undo });
  }, []);

  useEffect(
    () => store.subscribe(setSnapshot, (error) => notify(error.message, 'error')),
    [store, notify],
  );
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo ? 7000 : 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Só na memória: fechar a aba perderia o que ainda não foi enviado.
  const atRisk = !store.durable && Boolean(snapshot?.pending);
  useEffect(() => {
    if (!atRisk) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [atRisk]);

  const ledger = useMemo(() => (db ? new Ledger(db, today) : null), [db, today]);

  const value = useMemo<AppState | null>(() => {
    if (!snapshot || !ledger) return null;
    const { db: _db, ...status } = snapshot;
    return {
      ledger, today, month, setMonth, me, store, status, toast, editor, logout, news, markSeen,
      run(action, message, seen = ledger) {
        try {
          const change = toChange(seen.db, action(), message ?? 'Alteração');
          const bad = change.parts.find((p) => p.after && invalidField(p.collection, p.after));
          if (bad) throw new Error('Há um valor inválido ou alto demais. Confira os campos.');
          store.commit(change);
          if (message) notify(message, 'ok', invert(change));
          return true;
        } catch (error) {
          notify((error as Error).message, 'error');
          return false;
        }
      },
      notify: (text, tone) => notify(text, tone),
      undo() {
        if (toast?.undo) store.commit(toast.undo);
        setToast(null);
      },
      dismissToast: () => setToast(null),
      openEditor: setEditor,
      closeEditor: () => setEditor(null),
    };
  }, [snapshot, ledger, today, month, me, toast, editor, logout, news, markSeen, store, notify]);

  if (!value) return <>{props.loading}</>;
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}

/** Nenhum registro financeiro. A lista de compras não conta. */
export const isEmpty = (db: Database) => COLLECTIONS.every((name) => name === 'purchases' || db[name].length === 0);
