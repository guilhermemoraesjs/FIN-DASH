import { useEffect, useMemo, useState } from 'react';
import { createFirestoreStore, findMember, login, logout, watchUser, type User } from '../data/firebase';
import type { PersonId } from '../domain/types';
import { App } from './App';
import { AppProvider } from './state';

type Access =
  | { step: 'loading' }
  | { step: 'login' }
  | { step: 'denied'; email: string }
  | { step: 'failed'; user: User }
  | { step: 'ready'; me: PersonId };

export function Splash({ children }: { children?: React.ReactNode }) {
  return <div className="splash"><span className="brand">FIN<b>DASH</b></span>{children ?? <span className="spinner" role="status" aria-label="Carregando" />}</div>;
}

/** Só abre os dados para quem está na lista `members` do Firestore. */
export function Gate() {
  const [access, setAccess] = useState<Access>({ step: 'loading' });
  const [error, setError] = useState('');

  const check = (user: User) => {
    setAccess({ step: 'loading' });
    findMember(user).then(
      (me) => setAccess(me ? { step: 'ready', me } : { step: 'denied', email: user.email ?? '' }),
      () => setAccess({ step: 'failed', user }),
    );
  };
  useEffect(() => watchUser((user) => (user ? check(user) : setAccess({ step: 'login' }))), []);
  const store = useMemo(() => (access.step === 'ready' ? createFirestoreStore() : null), [access.step]);

  if (access.step === 'ready' && store) {
    return <AppProvider store={store} me={access.me} logout={() => void logout()} loading={<Splash />}><App /></AppProvider>;
  }
  if (access.step === 'login') {
    return (
      <Splash>
        <p>As finanças do Gui e da Tati, em um só lugar.</p>
        <button className="btn primary" onClick={() => { setError(''); login().catch((e: Error) => setError(e.message)); }}>Entrar com Google</button>
        {error && <p className="field-error" role="alert">{error}</p>}
      </Splash>
    );
  }
  if (access.step === 'denied') {
    return (
      <Splash>
        <p>A conta {access.email} não tem acesso.</p>
        <button className="btn" onClick={() => void logout()}>Usar outra conta</button>
      </Splash>
    );
  }
  if (access.step === 'failed') {
    return (
      <Splash>
        <p>Não foi possível conectar. Verifique a internet.</p>
        <button className="btn primary" onClick={() => check(access.user)}>Tentar de novo</button>
      </Splash>
    );
  }
  return <Splash />;
}
