import { createEntry, type EntryDraft } from './commands';
import type { ISODate, Month } from './dates';
import { PURCHASE_LABEL } from './labels';
import type { Ledger } from './ledger';
import { sumBy, type Cents } from './money';
import { normalize } from './text';
import type { Database, Op, Purchase, PurchaseCategory } from './types';

/** Na ordem em que aparecem na tela. */
export const PURCHASE_CATEGORIES = Object.keys(PURCHASE_LABEL) as PurchaseCategory[];

export interface PurchaseGroup {
  category: PurchaseCategory;
  items: Purchase[];
}

export interface ShoppingList {
  pending: PurchaseGroup[];
  bought: PurchaseGroup[];
  pendingCount: number;
  boughtCount: number;
  /** Só o que tem valor informado. */
  estimate: Cents;
  /** Pendentes sem valor: a estimativa não os inclui. */
  unpriced: number;
}

const grouped = (items: Purchase[]): PurchaseGroup[] => PURCHASE_CATEGORIES
  .map((category) => ({
    category,
    items: items.filter((p) => p.category === category).sort((a, b) => normalize(a.name).localeCompare(normalize(b.name)) || a.id.localeCompare(b.id)),
  }))
  .filter((g) => g.items.length > 0);

export function shoppingList(db: Database, month: Month): ShoppingList {
  const items = db.purchases.filter((p) => p.month === month);
  const pending = items.filter((p) => !p.bought);
  const bought = items.filter((p) => p.bought);
  return {
    pending: grouped(pending), bought: grouped(bought), pendingCount: pending.length, boughtCount: bought.length,
    estimate: sumBy(pending, (p) => p.amount ?? 0), unpriced: pending.filter((p) => p.amount === null).length,
  };
}

/** A despesa registrada a partir do item ainda está em Saídas. */
export const expenseExists = (db: Database, item: Purchase): boolean => item.expenseId !== null &&
  [...db.entries, ...db.series].some((d) => d.id === item.expenseId);

/** Só há o que perguntar quando existe valor e a compra ainda não virou despesa. */
export const asksExpense = (db: Database, item: Purchase): boolean => !item.bought && item.amount !== null && !expenseExists(db, item);

const set = (doc: Purchase): Op => ({ type: 'set', collection: 'purchases', doc });

/** Muda só a situação do item. Nunca mexe em despesas. */
export const markBought = (item: Purchase, bought: boolean, today: ISODate): Op[] =>
  [set({ ...item, bought, boughtOn: bought ? today : null })];

/**
 * Despesa e item comprado, na mesma gravação: ou os dois, ou nenhum. O id da despesa vem do item,
 * então os dois aparelhos escreveriam no mesmo registro, nunca em dois.
 */
export function registerExpense(item: Purchase, draft: EntryDraft, ledger: Ledger, today: ISODate): Op[] {
  const expenseId = `compra-${item.id}`;
  return [...createEntry(draft, ledger, expenseId), set({ ...item, bought: true, boughtOn: today, expenseId })];
}
