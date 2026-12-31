import { useEffect, useRef, useState } from 'react';
import { createFirestoreRemote, findMember, login, logout, rememberLogin, watchUser, type User } from '../data/firebase';
import { clearLeftovers } from '../data/leftovers';
import { SyncStore } from '../data/sync';
import { createDeviceVault, createMemoryVault } from '../data/vault';
import { today } from '../domain/dates';
import type { PersonId } from '../domain/types';
import { Switch } from '../ui/kit';
import { App } from './App';
import { AppProvider } from './state';

type Access =
  | { step: 'loading' }
  | { step: 'login' }
  | { step: 'denied'; email: string }
  | { step: 'failed'; user: User }
  /** Saiu, mas o navegador não deixou apagar os dados. */
  | { step: 'unclean' }
  | { step: 'ready'; me: PersonId; store: SyncStore };

const SHARED = 'fin-dash:shared';
const device = createDeviceVault();
const channel = new BroadcastChannel('fin-dash');
const lock = navigator.locks && (async <T,>(run: () => Promise<T>) => await navigator.locks.request('fin-dash', run) as T);
const within = <T,>(ms: number, work: Promise<T>) =>
  Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
const restart = () => location.replace(location.pathname + location.search);

export function Splash({ children }: { children?: React.ReactNode }) {
  return <div className="splash"><span className="brand">FIN<b>DASH</b></span>{children ?? <span className="spinner" role="status" aria-label="Carregando" />}</div>;
}

/** Só abre os dados para quem está na lista `members` do Firestore. */
export function Gate() {
  const [access, setAccess] = useState<Access>({ step: 'loading' });
  const store = useRef<SyncStore | null>(null);
  const leaving = useRef(false);
  const turn = useRef(0);

  /** Fecha o que está aberto e apaga do aparelho tudo que é financeiro. */
  const erase = async () => {
    store.current?.close();
    store.current = null;
    await device.wipe();
  };

  const check = async (user: User) => {
    const mine = ++turn.current;
    const current = () => mine === turn.current && !leaving.current;
    setAccess({ step: 'loading' });
    store.current?.close();
    const shared = sessionStorage.getItem(SHARED) === '1';
    let vault = shared ? createMemoryVault() : device;
    const owner = await vault.owner().catch(() => null);
    const known = owner?.uid === user.uid ? owner.person : null;
    let person: PersonId | null;
    try {
      if (known && !navigator.onLine) person = known;
      else person = await within(known ? 5000 : 15000, findMember(user));
    } catch {
      // Sem resposta do servidor: só abre se este aparelho já era desta pessoa.
      person = known;
      if (!known) return void (current() && setAccess({ step: 'failed', user }));
    }
    if (!current()) return;
    if (!person) {
      await erase().catch(() => {});
      return void (current() && setAccess({ step: 'denied', email: user.email ?? '' }));
    }
    // Sem armazenamento (janela privada em alguns navegadores), funciona só em memória.
    await vault.open(user.uid, person).catch(() => {
      vault = createMemoryVault();
      return vault.open(user.uid, person);
    });
    if (!current()) return;
    const next = new SyncStore({
      remote: createFirestoreRemote(user.email!), vault, me: person, today, lock: vault.durable ? lock : undefined,
      online: () => navigator.onLine,
      announce: () => channel.postMessage('queue'),
      onRevoked: () => void erase().catch(() => {}).then(() => {
        if (current()) setAccess({ step: 'denied', email: user.email ?? '' });
      }),
    });
    store.current = next;
    setAccess({ step: 'ready', me: person, store: next });
  };

  /** Apaga antes de sair: se algo falhar no meio, ninguém encontra os dados. */
  const leave = async () => {
    leaving.current = true;
    setAccess({ step: 'loading' });
    let clean = true;
    await erase().catch(() => { clean = false; });
    await clearLeftovers().catch(() => { clean = false; });
    sessionStorage.removeItem(SHARED);
    await logout().catch(() => {});
    channel.postMessage('left');
    if (clean) restart();
    else setAccess({ step: 'unclean' });
  };

  useEffect(() => {
    const stop = watchUser((user) => {
      if (leaving.current) return;
      if (user) return void check(user);
      turn.current++;
      // Sessão encerrada em outra aba, ou expirada: os dados saem junto.
      erase().then(() => setAccess({ step: 'login' }), () => setAccess({ step: 'login' }));
    });
    channel.onmessage = ({ data }) => {
      if (data === 'queue') void store.current?.reload();
      if (data === 'left' && !leaving.current && store.current?.durable) {
        leaving.current = true;
        store.current.close();
        restart();
      }
    };
    return () => {
      stop();
      channel.onmessage = null;
    };
  }, []);

  if (access.step === 'ready') {
    return <AppProvider key={access.me} store={access.store} me={access.me} logout={() => void leave()} loading={<Splash />}><App /></AppProvider>;
  }
  if (access.step === 'login') return <Login />;
  if (access.step === 'denied') {
    return (
      <Splash>
        <p>A conta {access.email} não tem acesso.</p>
        <button className="btn" onClick={() => void leave()}>Usar outra conta</button>
      </Splash>
    );
  }
  if (access.step === 'failed') {
    return (
      <Splash>
        <p>Não foi possível conectar. Verifique a internet.</p>
        <button className="btn primary" onClick={() => void check(access.user)}>Tentar de novo</button>
      </Splash>
    );
  }
  if (access.step === 'unclean') {
    return (
      <Splash>
        <p role="alert">Você saiu, mas o navegador não deixou apagar os dados guardados neste aparelho. Tente de novo ou limpe os dados deste site nas configurações do navegador.</p>
        <button className="btn primary" onClick={() => void leave()}>Tentar de novo</button>
      </Splash>
    );
  }
  return <Splash />;
}

function Login() {
  const [shared, setShared] = useState(false);
  const [error, setError] = useState('');
  // Definido antes do clique: esperar depois dele faz o Safari bloquear a janela do Google.
  useEffect(() => void rememberLogin(!shared).catch(() => {}), [shared]);
  const enter = () => {
    setError('');
    if (shared) sessionStorage.setItem(SHARED, '1');
    else sessionStorage.removeItem(SHARED);
    login().catch((e: Error) => setError(e.message));
  };
  return (
    <Splash>
      <p>As finanças do Gui e da Tati, em um só lugar.</p>
      <button className="btn primary" onClick={enter}>Entrar com Google</button>
      <Switch label="Aparelho compartilhado" checked={shared} onChange={setShared} />
      <p className="field-hint">{shared
        ? 'Nada fica guardado aqui, e o acesso termina ao fechar esta aba. Sem internet, não feche antes de enviar.'
        : 'Marque se outras pessoas usam este navegador.'}</p>
      {error && <p className="field-error" role="alert">{error}</p>}
    </Splash>
  );
}
