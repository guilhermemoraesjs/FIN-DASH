import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence, browserPopupRedirectResolver, connectAuthEmulator, GoogleAuthProvider, initializeAuth,
  onAuthStateChanged, signInWithCredential, signInWithPopup, signOut, type User,
} from 'firebase/auth';
import {
  collection, connectFirestoreEmulator, doc, getDoc, initializeFirestore, onSnapshot, persistentLocalCache,
  persistentMultipleTabManager, writeBatch,
} from 'firebase/firestore';
import { COLLECTIONS, emptyDatabase, type Database, type Op, type PersonId } from '../domain/types';
import type { Store } from './store';

/** Emuladores locais; a condição some do código publicado. */
const EMULATED = import.meta.env.DEV && import.meta.env.VITE_EMULATOR === '1';

// Identifica o projeto; não é segredo. Quem protege os dados é o firestore.rules.
const app = initializeApp({
  apiKey: 'AIzaSyCksV5Rh_bqxc8CDGY_gKmOQ3EGrnmF-us',
  authDomain: 'fin-dash-fc0a8.firebaseapp.com',
  projectId: EMULATED ? 'demo-fin-dash' : 'fin-dash-fc0a8',
  storageBucket: 'fin-dash-fc0a8.firebasestorage.app',
  messagingSenderId: '486217263252',
  appId: '1:486217263252:web:fa91df24c5375c6617ac81',
});

const auth = initializeAuth(app, {
  persistence: browserLocalPersistence,
  popupRedirectResolver: browserPopupRedirectResolver,
});

const firestore = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

if (EMULATED) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(firestore, '127.0.0.1', 8080);
}

const HOUSEHOLD = ['households', 'gui-tati'] as const;
/** Limite do Firestore por lote. */
const BATCH_SIZE = 500;

export type { User };
export const watchUser = (callback: (user: User | null) => void) => onAuthStateChanged(auth, callback);
export const logout = () => signOut(auth);

export async function login(): Promise<void> {
  if (EMULATED) {
    const email = new URLSearchParams(location.search).get('email') ?? 'gui@example.com';
    const token = JSON.stringify({ sub: email, email, email_verified: true });
    await signInWithCredential(auth, GoogleAuthProvider.credential(token));
    return;
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    await signInWithPopup(auth, provider);
  } catch (error) {
    const code = (error as { code?: string }).code ?? '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return;
    const messages: Record<string, string> = {
      'auth/popup-blocked': 'O navegador bloqueou a janela de login. Libere pop-ups e tente de novo.',
      'auth/network-request-failed': 'Sem conexão. Verifique a internet e tente de novo.',
      'auth/unauthorized-domain': 'Este endereço ainda não foi autorizado no Firebase (Authentication › Settings).',
      'auth/operation-not-allowed': 'O login com Google ainda não foi ativado no Firebase.',
      'auth/configuration-not-found': 'O login com Google ainda não foi ativado no Firebase.',
    };
    throw new Error(messages[code] ?? 'Não foi possível entrar. Tente de novo.');
  }
}

/** Quem é esta pessoa na família; null se o e-mail não foi liberado. */
export async function findMember(user: User): Promise<PersonId | null> {
  if (!user.email) return null;
  try {
    const member = await getDoc(doc(firestore, 'members', user.email));
    if (!member.exists()) return null;
    return member.data().person === 'tati' ? 'tati' : 'gui';
  } catch (error) {
    if ((error as { code?: string }).code === 'permission-denied') return null;
    throw error;
  }
}

export function createFirestoreStore(): Store {
  let reportError: (error: Error) => void = () => {};
  return {
    subscribe(onData, onSync, onError) {
      reportError = onError;
      const db: Database = emptyDatabase();
      const state = new Map<string, { pending: boolean; cached: boolean }>();
      let scheduled: ReturnType<typeof setTimeout> | undefined;

      const sync = () => {
        const all = [...state.values()];
        if (!navigator.onLine) onSync('offline');
        else if (all.some((s) => s.pending)) onSync('saving');
        else onSync(all.some((s) => s.cached) ? 'offline' : 'synced');
      };
      // Um lote mexe em várias coleções; espera todas para nunca mostrar um estado pela metade.
      const publish = () => {
        if (state.size < COLLECTIONS.length) return;
        clearTimeout(scheduled);
        scheduled = setTimeout(() => onData({ ...db }), 0);
      };

      const stops = COLLECTIONS.map((name) =>
        onSnapshot(
          collection(firestore, ...HOUSEHOLD, name),
          { includeMetadataChanges: true },
          (snapshot) => {
            const firstTime = !state.has(name);
            state.set(name, {
              pending: snapshot.metadata.hasPendingWrites,
              cached: snapshot.metadata.fromCache,
            });
            if (firstTime || snapshot.docChanges().length > 0) {
              (db[name] as unknown[]) = snapshot.docs.map((d) => d.data());
              publish();
            }
            sync();
          },
          () => onError(new Error('Não foi possível ler os dados. Entre novamente.')),
        ));
      window.addEventListener('online', sync);
      window.addEventListener('offline', sync);
      return () => {
        clearTimeout(scheduled);
        stops.forEach((stop) => stop());
        window.removeEventListener('online', sync);
        window.removeEventListener('offline', sync);
      };
    },

    async commit(ops: Op[]) {
      for (let start = 0; start < ops.length; start += BATCH_SIZE) {
        const batch = writeBatch(firestore);
        for (const op of ops.slice(start, start + BATCH_SIZE)) {
          const id = op.type === 'set' ? op.doc.id : op.id;
          const ref = doc(firestore, ...HOUSEHOLD, op.collection, id);
          if (op.type === 'set') batch.set(ref, { ...op.doc });
          else batch.delete(ref);
        }
        // Sem internet a promessa só resolve ao reconectar; a tela já reflete a cópia local.
        batch.commit().catch(() =>
          reportError(new Error('O servidor recusou a alteração e ela foi desfeita.')));
      }
    },
  };
}
