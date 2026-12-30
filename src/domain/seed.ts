import type { Category } from './types';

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
