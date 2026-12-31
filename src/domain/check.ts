import type { ISODate } from './dates';
import { Ledger } from './ledger';
import { applyWrites, type Change, type Part, type Problem } from './merge';
import { formatMoney, sumBy } from './money';
import { DEFAULT_CATEGORIES } from './seed';
import type { Contribution, Database, Doc, InvoicePayment } from './types';

const PARENTS = ['cards', 'accounts', 'categories', 'goals', 'series'];

/** Alterações cujo acerto depende de outros registros, não só do próprio documento. */
export const needsCheck = (change: Change): boolean => !change.accepted && change.parts.some((p) =>
  p.collection === 'payments' || p.collection === 'contributions' || (p.after === null && PARENTS.includes(p.collection)));

const problem = (message: string, over: Partial<Problem> = {}): Problem =>
  ({ kind: 'check', message, differences: [], canForce: true, ...over });
const removal = (collection: Part['collection'], doc: Doc): Part =>
  ({ collection, id: doc.id, before: doc, base: doc, after: null });

/** Confere a alteração contra os dados mais recentes do servidor, já com o que a outra pessoa registrou. */
export function checkChange(change: Change, db: Database, today: ISODate): Problem | null {
  if (!needsCheck(change)) return null;
  const inChange = (collection: string, id: string) => change.parts.some((p) => p.collection === collection && p.id === id);
  // Reenvio de algo que já chegou não conta duas vezes.
  const after = new Ledger(applyWrites(db, change.parts.map((p) => ({ collection: p.collection, id: p.id, doc: p.after }))), today);

  for (const part of change.parts) {
    if (part.collection === 'payments' && part.after) {
      const payment = part.after as InvoicePayment;
      const invoice = after.invoice(payment.cardId, payment.invoiceMonth);
      if (invoice && invoice.credit > 0) {
        const others = sumBy(invoice.payments.filter((p) => p.id !== payment.id), (p) => p.amount);
        return problem(`Esta fatura já tem ${formatMoney(others)} pagos. Com mais ${formatMoney(payment.amount)}, passa ${
          formatMoney(invoice.credit)} do total. Confira se não é o mesmo pagamento.`);
      }
    }
    if (part.collection === 'contributions') {
      const moved = (part.after ?? part.before) as Contribution;
      const goal = after.db.goals.find((g) => g.id === moved.goalId);
      if (goal && after.goalBalance(goal) < 0) return problem(`A meta ${goal.name} ficaria com saldo negativo.`);
      if (part.after && moved.month && after.summary(moved.month).available < 0) {
        return problem('O excedente deste mês já foi direcionado. Guardar mais este valor passa do que sobra.');
      }
    }
    if (part.after !== null) continue;
    if (part.collection === 'series') {
      const extra = db.entries.filter((e) => e.seriesId === part.id && !inChange('entries', e.id)).map((e) => removal('entries', e));
      if (extra.length) return problem('Enquanto isso, outros meses desta repetição foram pagos ou alterados. Apagar tudo remove esses registros também.', { extra });
    }
    if (part.collection === 'goals') {
      const extra = db.contributions.filter((c) => c.goalId === part.id && !inChange('contributions', c.id)).map((c) => removal('contributions', c));
      if (extra.length) return problem('Enquanto isso, esta meta recebeu novos movimentos. Apagar a meta remove esses registros também.', { extra });
    }
    const field = { cards: 'cardId', accounts: 'accountId', categories: 'categoryId' }[part.collection as string] as 'cardId' | undefined;
    // Apagar a personalização de uma categoria padrão só devolve o nome original.
    const isDefault = DEFAULT_CATEGORIES.some((c) => c.id === part.id);
    if (field && !isDefault && part.before && after.references(field, part.id) > 0) {
      return problem('Este cadastro passou a ter lançamentos. Dá para desativar, mas não apagar.', { canForce: false });
    }
  }
  return null;
}
