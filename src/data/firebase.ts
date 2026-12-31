import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence, browserPopupRedirectResolver, browserSessionPersistence, connectAuthEmulator,
  GoogleAuthProvider, initializeAuth, onAuthStateChanged, setPersistence, signInWithCredential, signInWithPopup,
  signOut, type User,
} from 'firebase/auth';
import {
  collection, connectFirestoreEmulator, doc, getDocFromServer, getDocsFromServer, getFirestore, limit, onSnapshot,
  query, runTransaction,
} from 'firebase/firestore';
import type { Database, Doc, PersonId } from '../domain/types';
import { fromRaw, joinSeries, LATER_COLLECTIONS, RAW_COLLECTIONS, revisionId, toRaw, type RawCollection, type RawDoc } from './docs';
import type { Remote, RemoteEvents, RestoreMarker } from './remote';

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
  persistence: [browserLocalPersistence, browserSessionPersistence],
  popupRedirectResolver: browserPopupRedirectResolver,
});

// Sem o cache do próprio Firestore: ele sobrevive ao "Sair" e reenvia gravações às cegas.
// O que fica no aparelho está em `vault.ts`, e o envio, em `sync.ts`.
const firestore = getFirestore(app);

if (EMULATED) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(firestore, '127.0.0.1', 8080);
}

const HOUSEHOLD = ['households', 'gui-tati'] as const;
export type { User };
export const watchUser = (callback: (user: User | null) => void) => onAuthStateChanged(auth, callback);
export const logout = () => signOut(auth);

/** Em aparelho compartilhado, o login vale só para esta aba. Precisa vir antes do clique em entrar. */
export const rememberLogin = (remember: boolean) =>
  setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);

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

const personOf = (data: Record<string, unknown> | undefined): PersonId | null =>
  data?.person === 'gui' || data?.person === 'tati' ? data.person : null;
const codeOf = (error: unknown) => (error as { code?: string } | null)?.code ?? '';

/** Quem é esta pessoa na família, segundo o servidor; null se o e-mail não foi liberado. */
export async function findMember(user: User): Promise<PersonId | null> {
  if (!user.email) return null;
  try {
    return personOf((await getDocFromServer(doc(firestore, 'members', user.email))).data());
  } catch (error) {
    if (codeOf(error) === 'permission-denied') return null;
    throw error;
  }
}

const col = (name: string) => collection(firestore, ...HOUSEHOLD, name);
const at = (name: string, id: string) => doc(firestore, ...HOUSEHOLD, name, id);
const REFUSED = ['permission-denied', 'invalid-argument', 'out-of-range', 'not-found'];

export function createFirestoreRemote(email: string): Remote {
  return {
    listen(events: RemoteEvents) {
      const raw = {} as Record<RawCollection, RawDoc[]>;
      const fresh = new Map<string, boolean>();
      const expected = RAW_COLLECTIONS.length + 1;
      let marker: RestoreMarker | null = null;
      let last: Database | undefined;
      let scheduled: ReturnType<typeof setTimeout> | undefined;
      let over = false;

      const revoked = () => {
        if (over) return;
        over = true;
        stop();
        events.onRevoked();
      };
      const received = (name: string, fromCache: boolean) => {
        fresh.set(name, !fromCache);
        const live = fresh.size === expected && [...fresh.values()].every(Boolean);
        // Uma gravação mexe em várias coleções; junta tudo para não mostrar um estado pela metade.
        if (!fromCache && RAW_COLLECTIONS.every((n) => raw[n])) {
          clearTimeout(scheduled);
          scheduled = setTimeout(() => {
            last = fromRaw(raw, last);
            events.onData(last, marker);
            events.onLive(live);
          }, 0);
        } else if (!live) events.onLive(false);
      };
      const failed = (error: unknown) => {
        if (codeOf(error) === 'permission-denied') revoked();
        else events.onLive(false);
      };
      const stops = [
        ...RAW_COLLECTIONS.map((name) => onSnapshot(col(name), { includeMetadataChanges: true }, (snapshot) => {
          // Sem conexão, o Firestore entrega um retrato vazio ou velho; só vale o que veio do servidor.
          if (!snapshot.metadata.fromCache) raw[name] = snapshot.docs.map((d) => d.data() as RawDoc);
          received(name, snapshot.metadata.fromCache);
        }, (error) => {
          if (!LATER_COLLECTIONS.includes(name) || codeOf(error) !== 'permission-denied') return failed(error);
          raw[name] = [];
          events.onLimited?.();
          received(name, false);
        })),
        onSnapshot(at('control', 'restore'), { includeMetadataChanges: true }, (snapshot) => {
          if (!snapshot.metadata.fromCache) marker = (snapshot.data() as RestoreMarker | undefined) ?? null;
          received('control', snapshot.metadata.fromCache);
        }, failed),
        // Tirar alguém de `members` fecha o app dela na hora, sem esperar recarregar.
        onSnapshot(doc(firestore, 'members', email), { includeMetadataChanges: true }, (snapshot) => {
          if (!snapshot.metadata.fromCache && !personOf(snapshot.data())) revoked();
        }, failed),
      ];
      function stop() {
        over = true;
        clearTimeout(scheduled);
        stops.forEach((s) => s());
      }
      return stop;
    },

    transact: (run) => runTransaction(firestore, (tx) => {
      const read = async (name: RawCollection, id: string) => (await tx.get(at(name, id))).data() as RawDoc | undefined;
      return run({
        async get(name, id) {
          const found = await read(name, id);
          if (!found || name !== 'series') return (found as unknown as Doc | undefined) ?? null;
          const revisions = new Map(await Promise.all((found.froms as number[])
            .map(async (from) => [revisionId(id, from), await read('revisions', revisionId(id, from))] as const)));
          const series = joinSeries(found, (r) => revisions.get(r));
          if (!series) throw new Error('Repetição incompleta no servidor.');
          return series;
        },
        write(name, id, next, previous) {
          for (const w of toRaw(name, id, next, previous)) {
            if (w.doc) tx.set(at(w.collection, w.id), w.doc);
            else tx.delete(at(w.collection, w.id));
          }
        },
        getMarker: async () => ((await tx.get(at('control', 'restore'))).data() as RestoreMarker | undefined) ?? null,
        setMarker(marker) {
          if (marker) tx.set(at('control', 'restore'), { ...marker });
          else tx.delete(at('control', 'restore'));
        },
      });
    }),

    async readAll() {
      // Com `limit`, a consulta é diferente da que está aberta e não reaproveita o resultado dela.
      const docs = await Promise.all(RAW_COLLECTIONS.map(async (name) => {
        const found = getDocsFromServer(query(col(name), limit(10000))).then((s) => s.docs.map((d) => d.data() as RawDoc));
        return [name, await found.catch((error) => {
          if (LATER_COLLECTIONS.includes(name) && codeOf(error) === 'permission-denied') return [];
          throw error;
        })] as const;
      }));
      return fromRaw(Object.fromEntries(docs) as Record<RawCollection, RawDoc[]>);
    },

    isRefusal: (error) => REFUSED.includes(codeOf(error)),
  };
}
