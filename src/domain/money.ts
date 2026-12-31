/** Todo valor monetário do sistema é um inteiro em centavos. */
export type Cents = number;
export const MAX_AMOUNT: Cents = 100_000_000_00;

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brlWhole = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0,
});

export const formatMoney = (cents: Cents): string => brl.format((cents || 0) / 100);

/** Sem centavos, para títulos e eixos. */
export const formatMoneyShort = (cents: Cents): string => brlWhole.format((cents || 0) / 100);

export const formatPercent = (ratio: number): string =>
  Number.isFinite(ratio) ? `${Math.round(ratio * 100)}%` : '—';

/**
 * Lê o que a pessoa digitou em reais. Aceita "1.234,56", "1234,56", "1234.56" e "R$ 50".
 * Retorna null quando não é um valor válido, em vez de adivinhar.
 */
export function parseMoney(input: string): Cents | null {
  const raw = input.replace(/R\$|\s/g, '');
  if (!raw) return null;
  let normalized: string;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(raw)) {
    normalized = raw.replace(/\./g, '').replace(',', '.');
  } else if (/^\d+(,\d{1,2})?$/.test(raw)) {
    normalized = raw.replace(',', '.');
  } else if (/^\d+\.\d{1,2}$/.test(raw)) {
    normalized = raw;
  } else {
    return null;
  }
  const cents = Math.round(Number(normalized) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

export const toInput = (cents: Cents): string =>
  (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Divide um total em partes iguais; os centavos que sobram vão para as primeiras partes. */
export function splitCents(total: Cents, parts: number): { base: Cents; remainder: number } {
  return { base: Math.floor(total / parts), remainder: total % parts };
}

export const sumBy = <T>(items: readonly T[], pick: (item: T) => Cents): Cents =>
  items.reduce((total, item) => total + pick(item), 0);
