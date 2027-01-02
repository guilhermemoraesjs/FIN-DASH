import { personName, type CollectionName, type Entry, type Series } from './types';

/**
 * A despesa que nasce de um item de compra tem sempre o mesmo id, derivado do item. Ela pode ser um
 * lançamento ou uma repetição, e só uma das duas coisas: os dois lugares são conferidos na gravação.
 */
export const expenseIdOf = (purchaseId: string) => `compra-${purchaseId}`;
export const isLinkedId = (id: string) => id.startsWith('compra-');

interface Target { collection: CollectionName; id: string; after: unknown; base: unknown }
type Expense = Entry | Series;

/** O outro lugar onde a despesa da mesma compra poderia estar. */
export function twinOf({ collection, id, after }: Omit<Target, 'base'>): { collection: 'entries' | 'series'; id: string } | null {
  if (!after || !isLinkedId(id)) return null;
  if (collection === 'series') return { collection: 'entries', id };
  // O mês de uma repetição não é a despesa da compra; a repetição é.
  return collection === 'entries' && !(after as Entry).seriesId ? { collection: 'series', id } : null;
}

/** A despesa já gravada que esta alteração contaria pela segunda vez. */
export function registeredBefore(
  parts: Target[], lookup: (collection: CollectionName, id: string) => unknown, same: (a: unknown, b: unknown) => boolean,
): Expense | null {
  for (const part of parts) {
    const twin = twinOf(part);
    if (!twin) continue;
    const stored = lookup(part.collection, part.id);
    if (stored) {
      // Criar de novo o que já existe. Reenvio do mesmo registro e edição seguem o caminho normal.
      if (!part.base && !same(stored, part.after)) return stored as Expense;
      continue;
    }
    // Trocar de lançamento para repetição apaga um e cria o outro na mesma gravação.
    const moved = parts.some((p) => p.collection === twin.collection && p.id === twin.id && !p.after);
    const other = moved ? null : lookup(twin.collection, twin.id);
    if (other) return other as Expense;
  }
  return null;
}

export function registeredMessage(expense: Expense, itemDeleted: boolean): string {
  const { description, person } = 'revisions' in expense ? expense.revisions[expense.revisions.length - 1] : expense;
  const type = !('revisions' in expense) ? 'simples' : expense.mode === 'installments' ? `parcelada em ${expense.installments} vezes` : 'recorrente';
  return `Esta compra já foi registrada como despesa em outro aparelho: “${description}”, ${type}, de ${personName(person)}. ${
    itemDeleted ? 'O item foi apagado da lista, mas a despesa continua em Saídas. ' : ''}Para não contar duas vezes, a sua não será gravada.`;
}
