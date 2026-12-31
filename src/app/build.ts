import { useEffect, useState } from 'react';
import { CURRENT, newerVersion, type Build } from '../domain/releases';
import type { PersonId } from '../domain/types';

declare const __BUILD__: Build;
export const BUILD: Build = __BUILD__;

/** Última versão cujas novidades cada pessoa abriu. Fica só no aparelho. */
const key = (me: PersonId) => `fin-dash:novidades:${me}`;
export function readSeen(me: PersonId): string | null {
  try {
    return localStorage.getItem(key(me));
  } catch {
    return null;
  }
}
export function saveSeen(me: PersonId, version: string): void {
  try {
    localStorage.setItem(key(me), version);
  } catch { /* Sem armazenamento, o aviso volta na próxima vez. */ }
}

const EVERY = 30 * 60_000;

/** Quem deixa o app aberto por dias também descobre que há versão nova publicada. */
export function usePublishedVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    if (BUILD.stage !== 'production') return;
    let last = 0;
    const check = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < EVERY) return;
      last = Date.now();
      try {
        const response = await fetch('/version.json', { cache: 'no-store' });
        if (response.ok) setVersion(newerVersion(BUILD.stage, CURRENT.version, await response.json()));
      } catch { /* Sem conexão: tenta na próxima. */ }
    };
    void check();
    const timer = setInterval(check, EVERY);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return version;
}
