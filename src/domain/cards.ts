import { addMonths, dateIn, monthOf, type ISODate, type Month } from './dates';
import type { Card } from './types';

type Cycle = Pick<Card, 'closingDay' | 'dueDay' | 'past'>;

export function invoiceDates(month: Month, card: Cycle): { closing: ISODate; due: ISODate } {
  const { closingDay, dueDay } = card.past?.find((p) => month <= p.until) ?? card;
  // A fatura fecha no mesmo mês em que vence só quando o vencimento vem depois do fechamento.
  const closingMonth = dueDay > closingDay ? month : addMonths(month, -1);
  return { closing: dateIn(closingMonth, closingDay), due: dateIn(month, dueDay) };
}

/**
 * Fatura (identificada pelo mês do vencimento) em que uma compra cai: a primeira que ainda
 * não fechou. Compra no dia do fechamento já entra na próxima, inclusive em meses curtos.
 */
export function invoiceMonthFor(date: ISODate, card: Cycle): Month {
  let month = monthOf(date);
  while (invoiceDates(month, card).closing <= date) month = addMonths(month, 1);
  return month;
}

/** Fatura que está recebendo compras hoje. */
export const openInvoiceMonth = (today: ISODate, card: Cycle): Month => invoiceMonthFor(today, card);
