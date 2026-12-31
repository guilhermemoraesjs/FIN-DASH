import { ValidationError } from './commands';
import type { Ledger } from './ledger';
import { applyWrites } from './merge';
import type { Category, EntryKind, Op } from './types';
import { normalize } from './text';

/** Sempre o mesmo id para o mesmo nome: se os dois criarem juntos, nasce uma fonte só. */
function idFor(kind: EntryKind, name: string): string {
  const key = normalize(name);
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  const slug = key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  return [kind === 'income' ? 'inc-own' : 'exp-own', slug, (hash >>> 0).toString(36)].filter(Boolean).join('-');
}

/** Fonte ou categoria com nome livre. Reaproveita a que já existe, mesmo com outra grafia ou arquivada. */
export function ownCategory(
  ledger: Ledger, kind: EntryKind, name: string, over: Partial<Category> = {},
): { category: Category; ops: Op[] } {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (!clean) throw new ValidationError({ categoryId: 'Dê um nome.' });
  const found = ledger.categories.find((c) => c.kind === kind && normalize(c.name) === normalize(clean));
  if (found?.active) return { category: found, ops: [] };
  let id = idFor(kind, clean);
  // O id já é de uma fonte que mudou de nome depois.
  for (let n = 2; !found && ledger.category(id); n++) id = `${idFor(kind, clean)}-${n}`;
  const category: Category = found ? { ...found, active: true }
    : { id, kind, name: clean, icon: kind === 'income' ? 'coins' : 'dots', adjustable: false, active: true, ...over };
  return { category, ops: [{ type: 'set', collection: 'categories', doc: category }] };
}

/** Troca o nome em todos os lançamentos iguais, depois de aplicar `ops`. Valores, datas e baixas não mudam. */
export function renameAll(ledger: Ledger, kind: EntryKind, from: string, to: string, ops: Op[]): Op[] {
  const db = applyWrites(ledger.db, ops.map((op) => (op.type === 'set'
    ? { collection: op.collection, id: op.doc.id, doc: op.doc } : { collection: op.collection, id: op.id, doc: null })));
  const old = (name: string) => normalize(name) === normalize(from);
  const description = to.trim();
  return [
    ...ops,
    ...db.entries.filter((e) => e.kind === kind && old(e.description))
      .map((e): Op => ({ type: 'set', collection: 'entries', doc: { ...e, description } })),
    ...db.series.filter((s) => s.kind === kind && s.revisions.some((r) => old(r.description)))
      .map((s): Op => ({
        type: 'set', collection: 'series',
        doc: { ...s, revisions: s.revisions.map((r) => (old(r.description) ? { ...r, description } : r)) },
      })),
  ];
}
