import type { AccountType, GoalType, Nature, Need, PaymentMethod, PurchaseCategory } from './types';

export const NATURE_LABEL: Record<Nature, string> = {
  fixed: 'Fixa',
  variable: 'Variável',
  oneoff: 'Pontual',
};

export const NEED_LABEL: Record<Need, string> = {
  essential: 'Essencial',
  other: 'Outras',
};

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  pix: 'Pix',
  debit: 'Débito',
  boleto: 'Boleto',
  transfer: 'Transferência',
  cash: 'Dinheiro',
  credit: 'Cartão de crédito',
};

export const ACCOUNT_LABEL: Record<AccountType, string> = {
  checking: 'Conta corrente',
  savings: 'Poupança',
  cash: 'Dinheiro',
  wallet: 'Carteira digital',
};

export const GOAL_LABEL: Record<GoalType, string> = {
  reserve: 'Reserva de emergência',
  travel: 'Viagem',
  purchase: 'Aquisição',
  investment: 'Investimento',
  other: 'Outro objetivo',
};

export const PURCHASE_LABEL: Record<PurchaseCategory, string> = {
  home: 'Casa',
  food: 'Alimentação',
  clothing: 'Vestuário',
  personal: 'Pessoal',
  electronics: 'Eletrônicos',
  gifts: 'Presentes',
  other: 'Outros',
};

export const INTERVAL_LABEL: Record<number, string> = {
  1: 'Todo mês',
  2: 'A cada 2 meses',
  3: 'A cada 3 meses',
  6: 'A cada 6 meses',
  12: 'Todo ano',
};
