import type { Category, MonthPlan } from './types';

const expense = (id: string, name: string, icon: string, adjustable: boolean): Category => ({
  id: `exp-${id}`, kind: 'expense', name, icon, adjustable, active: true,
});
const income = (id: string, name: string, icon: string): Category => ({
  id: `inc-${id}`, kind: 'income', name, icon, adjustable: false, active: true,
});

/** Ids fixos: se os dois abrirem o app vazio ao mesmo tempo, nada duplica. */
export const DEFAULT_CATEGORIES: Category[] = [
  income('salario-gui', 'Salário do Gui', 'briefcase'),
  income('salario-tati', 'Salário da Tati', 'briefcase'),
  income('extra', 'Renda extra', 'sparkles'),
  income('uber', 'Uber', 'car'),
  income('plantao', 'Plantão da Tati', 'heart'),
  income('outras', 'Outras entradas', 'coins'),
  expense('moradia', 'Moradia', 'home', false),
  expense('contas', 'Contas da casa', 'plug', false),
  expense('mercado', 'Mercado', 'cart', false),
  expense('alimentacao', 'Restaurantes e delivery', 'utensils', true),
  expense('transporte', 'Transporte', 'car', false),
  expense('saude', 'Saúde', 'heart', false),
  expense('educacao', 'Educação', 'book', false),
  expense('financiamento', 'Financiamentos', 'landmark', false),
  expense('impostos', 'Impostos e taxas', 'receipt', false),
  expense('assinaturas', 'Assinaturas', 'repeat', true),
  expense('lazer', 'Lazer', 'ticket', true),
  expense('vestuario', 'Vestuário', 'shirt', true),
  expense('viagem', 'Viagens', 'plane', true),
  expense('presentes', 'Presentes', 'gift', true),
  expense('outros', 'Outros', 'dots', true),
];

export const UBER = 'inc-uber';
/**
 * Categoria dos abastecimentos. Vira documento no primeiro deles, em vez de vir com o app: assim
 * as regras do Firestore não precisam conhecê-la.
 */
export const FUEL = 'exp-gasolina';
export const FUEL_CATEGORY: Category = expense('gasolina', 'Gasolina', 'fuel', false);
/** Uber e abastecimentos são sempre do Gui, mesmo quando a Tati registra. */
export const isGuis = (categoryId: string): boolean => categoryId === UBER || categoryId === FUEL;
export const SHIFT = 'inc-plantao';
export const TATI_SALARY = 'inc-salario-tati';
const EXTRA = ['inc-extra', UBER, SHIFT];
/** Renda extra ou receita previsível. As fontes de Uber e plantões são sempre extra. */
export const isExtra = (source: Category | undefined): boolean =>
  source !== undefined && (source.id === UBER || source.id === SHIFT || (source.extra ?? EXTRA.includes(source.id)));

export const FIRST_SHIFT_VALUE = 300_00;
/** Ponto de partida de todo mês: nenhuma meta vem do anterior. */
export const emptyPlan = (month: string): MonthPlan => ({
  id: month, goal: 0, split: 'value', uber: null, shifts: null, uberDays: 0, shiftCount: 0, shiftValue: null,
});
