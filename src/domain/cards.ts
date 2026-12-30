import { addMonths, dateIn, dayOf, monthOf, type ISODate, type Month } from './dates';
import type { Card } from './types';

type Cycle = Pick<Card, 'closingDay' | 'dueDay'>;

/** A fatura fecha no mesmo mês em que vence só quando o vencimento vem depois do fechamento. */
const closesInDueMonth = (card: Cycle) => card.dueDay > card.closingDay;

/**
 * Fatura (identificada pelo mês do vencimento) em que uma compra cai.
 * Compra no dia do fechamento já entra na próxima.
 */
export function invoiceMonthFor(date: ISODate, card: Cycle): Month {
  const closing = addMonths(monthOf(date), dayOf(date) >= card.closingDay ? 1 : 0);
  return closesInDueMonth(card) ? closing : addMonths(closing, 1);
}

export function invoiceDates(month: Month, card: Cycle): { closing: ISODate; due: ISODate } {
  const closingMonth = closesInDueMonth(card) ? month : addMonths(month, -1);
  return { closing: dateIn(closingMonth, card.closingDay), due: dateIn(month, card.dueDay) };
}

/** Fatura que está recebendo compras hoje. */
export const openInvoiceMonth = (today: ISODate, card: Cycle): Month => invoiceMonthFor(today, card);
