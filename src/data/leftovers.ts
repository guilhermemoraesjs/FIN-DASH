/** Cópias que a versão antiga do site deixava neste aparelho. O original está no Firestore. */
const COPIES = ['fd_bk_cards', 'fd_bk_txns'];
const KEYS = [...COPIES, 'fd_st', 'fp'];
const OLD_CACHE = 'firestore/[DEFAULT]/fin-dash-fc0a8/main';

export const hasOldCopy = (): boolean => COPIES.some((key) => localStorage.getItem(key) !== null);

export const exportOldCopy = (): string => JSON.stringify(
  Object.fromEntries(KEYS.map((key) => [key, JSON.parse(localStorage.getItem(key) ?? 'null')])), null, 2);

export async function clearLeftovers(): Promise<void> {
  KEYS.forEach((key) => localStorage.removeItem(key));
  const found = await indexedDB.databases?.().catch(() => []) ?? [];
  const names = new Set([OLD_CACHE, ...found.map((d) => d.name ?? '').filter((name) => name.startsWith('firestore/'))]);
  await Promise.all([...names].map((name) => new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(name);
    // Bloqueado = uma aba do site antigo ainda aberta; o navegador apaga quando ela fechar.
    request.onsuccess = request.onerror = request.onblocked = () => resolve();
  })));
}
