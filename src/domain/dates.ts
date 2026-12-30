/** Datas são textos locais, sem fuso: "2026-07-15" e meses "2026-07". */
export type ISODate = string;
export type Month = string;

const pad = (n: number) => String(n).padStart(2, '0');

export function today(now = new Date()): ISODate {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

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

/** 0 = domingo. */
export const weekdayOf = (date: ISODate): number =>
  new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, dayOf(date)).getDay();

export const isDate = (value: unknown): value is ISODate =>
  typeof value === 'string' &&
  /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(value) &&
  Number(value.slice(0, 4)) >= 2000 &&
  dayOf(value) >= 1 &&
  dayOf(value) <= daysInMonth(monthOf(value));

export const isMonth = (value: unknown): value is Month =>
  typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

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
export const fullDate = (date: ISODate): string => date.split('-').reverse().join('/');
