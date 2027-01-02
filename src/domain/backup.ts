import { fullDate } from './dates';
import { METHOD_LABEL, NATURE_LABEL, NEED_LABEL } from './labels';
import type { Ledger } from './ledger';
import type { Month } from './dates';
import { findProblems } from './schema';
import { COLLECTIONS, personName, type Database } from './types';

/** 2: planos de renda extra, classificação das despesas e custos das entradas. 3: gasolina do dia e litros. 4: lista de compras. */
export const SCHEMA_VERSION = 4;

export const exportBackup = (db: Database): string =>
  JSON.stringify({ app: 'fin-dash', version: SCHEMA_VERSION, exportedAt: new Date().toISOString(), data: db }, null, 2);

/** Confere o arquivo inteiro antes de qualquer gravação e diz o que está errado. */
export function parseBackup(text: string): Database {
  let parsed: { app?: unknown; version?: unknown; data?: Record<string, unknown> };
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('O arquivo não é um backup válido.');
  }
  if (parsed?.app !== 'fin-dash' || typeof parsed.data !== 'object' || !parsed.data) {
    throw new Error('O arquivo não é um backup do FIN-DASH.');
  }
  const { data, version } = parsed;
  if (typeof version !== 'number' || version > SCHEMA_VERSION) {
    throw new Error('Este backup veio de uma versão mais nova do app. Atualize a página e tente de novo.');
  }
  // Arquivos da versão 1 não tinham planos; o resto não mudou.
  if (version === 1 && !('plans' in data)) data.plans = [];
  if (version <= 3 && !('purchases' in data)) data.purchases = [];
  if (!COLLECTIONS.every((name) => Array.isArray(data[name])) || Object.keys(data).length !== COLLECTIONS.length) {
    throw new Error('O backup está incompleto ou foi alterado. Nada foi restaurado.');
  }
  const db = data as unknown as Database;
  const problems = findProblems(db);
  if (problems.length) {
    const more = problems.length > 1 ? ` (e mais ${problems.length - 1})` : '';
    throw new Error(`O backup tem registros inválidos e nada foi restaurado. ${problems[0]}${more}.`);
  }
  return db;
}

/** Aspas e proteção contra fórmulas ao abrir em planilhas. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

const decimal = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

export function exportCsv(ledger: Ledger, months: Month[]): string {
  const header = [
    'Mês', 'Data', 'Tipo', 'Descrição', 'Valor', 'Categoria', 'Responsável', 'Classificação',
    'Pagamento', 'Conta ou cartão', 'Parcela', 'Situação', 'Etiqueta', 'Observações',
    'Essencial ou outras', 'Valor bruto', 'Custos', 'Gasolina do dia', 'Litros',
  ];
  const rows = months.flatMap((month) => ledger.occurrences(month).map((o) => [
    cell(month), cell(fullDate(o.date)), cell(o.kind === 'income' ? 'Entrada' : 'Saída'), cell(o.description),
    cell(decimal(o.amount)),
    cell(ledger.category(o.categoryId)?.name ?? ''), cell(personName(o.person)),
    cell(o.nature ? NATURE_LABEL[o.nature] : ''), cell(o.method ? METHOD_LABEL[o.method] : ''),
    cell(ledger.card(o.cardId)?.name ?? ledger.account(o.accountId)?.name ?? ''),
    cell(o.installment ? `${o.installment.number} de ${o.installment.total}` : ''),
    cell(o.settled ? (o.kind === 'income' ? 'Recebido' : 'Pago') : (o.kind === 'income' ? 'Previsto' : 'Pendente')),
    cell(o.tag), cell(o.notes),
    cell(o.kind === 'expense' ? NEED_LABEL[ledger.needOf(o)] : ''),
    cell(o.costs ? decimal(o.amount + o.costs) : ''), cell(o.costs ? decimal(o.costs) : ''),
    cell(o.fuel ? decimal(o.fuel) : ''), cell(o.liters ? String(o.liters / 1000).replace('.', ',') : ''),
  ].join(';')));
  return `\ufeff${[header.map(cell).join(';'), ...rows].join('\r\n')}`;
}
