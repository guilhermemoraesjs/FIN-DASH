/** Datas são textos locais, sem fuso: "2026-07-15" e meses "2026-07". */
export type ISODate = string;
export type Month = string;

const pad = (n: number) => String(n).padStart(2, '0');

/** O dia é sempre o de Brasília, mesmo com o aparelho em outro fuso. "sv-SE" escreve 2026-07-15. */
const BRASILIA = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
export const today = (now = new Date()): ISODate => BRASILIA.format(now);

export const monthOf = (date: ISODate): Month => date.slice(0, 7);
export const dayOf = (date: ISODate): number => Number(date.slice(8, 10));

const toIndex = (month: Month) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;

export function addMonths(month: Month, count: number): Month {
  const index = toIndex(month) + count;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${pad((index % 12) + 1)}`;
}

/** Quantos meses separam `from` de `to` (negativo se `to` vier antes). */
export const monthsBetween = (from: Month, to: Month): number => toIndex(to) - toIndex(from);

export const monthRange = (start: Month, count: number): Month[] =>
  Array.from({ length: count }, (_, i) => addMonths(start, i));

export const daysInMonth = (month: Month): number =>
  new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();

/** Dia 31 em fevereiro vira o último dia do mês. */
export const dateIn = (month: Month, day: number): ISODate =>
  `${month}-${pad(Math.min(day, daysInMonth(month)))}`;

const DAY = 86_400_000;
/** Conta em UTC, onde todo dia tem 24 horas. */
export const addDays = (date: ISODate, count: number): ISODate =>
  new Date(Date.parse(date) + count * DAY).toISOString().slice(0, 10);
/** Quantos dias separam `from` de `to` (negativo se `to` vier antes). */
export const daysBetween = (from: ISODate, to: ISODate): number => (Date.parse(to) - Date.parse(from)) / DAY;

/** 0 = domingo. */
export const weekdayOf = (date: ISODate): number =>
  new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, dayOf(date)).getDay();

export const isDate = (value: unknown): value is ISODate =>
  typeof value === 'string' &&
  /^20\d{2}-(0[1-9]|1[0-2])-\d{2}$/.test(value) &&
  dayOf(value) >= 1 &&
  dayOf(value) <= daysInMonth(monthOf(value));

export const isMonth = (value: unknown): value is Month =>
  typeof value === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);

const NAMES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

export const monthName = (month: Month): string => NAMES[Number(month.slice(5, 7)) - 1];
export const monthLabel = (month: Month): string => {
  const name = monthName(month);
  return `${name[0].toUpperCase()}${name.slice(1)} ${month.slice(0, 4)}`;
};
export const monthShort = (month: Month): string => monthName(month).slice(0, 3);
export const monthTiny = (month: Month): string => `${monthShort(month)}/${month.slice(2, 4)}`;

export const dayLabel = (date: ISODate): string => `${dayOf(date)} ${monthShort(monthOf(date))}`;
/** "Sexta-feira, 15 de janeiro". */
export const longDay = (date: ISODate): string =>
  `${['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'][weekdayOf(date)]}, ${dayOf(date)} de ${monthName(monthOf(date))}`;
/** Há quanto tempo um vencimento passou. */
export const lateLabel = (date: ISODate, now: ISODate): string => {
  const days = daysBetween(date, now);
  return days === 1 ? 'Venceu ontem' : `Há ${days} dias`;
};
export const fullDate = (date: ISODate): string => date.split('-').reverse().join('/');
