import { fullDate, isDate, isMonth } from './dates';
import { METHOD_LABEL, NATURE_LABEL } from './labels';
import type { Ledger } from './ledger';
import type { Month } from './dates';
import { COLLECTIONS, emptyDatabase, personName, type Database, type Op } from './types';

export const SCHEMA_VERSION = 1;

export const exportBackup = (db: Database): string =>
  JSON.stringify({ app: 'fin-dash', version: SCHEMA_VERSION, exportedAt: new Date().toISOString(), data: db }, null, 2);

const amountOk = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0;

/** Recusa o arquivo inteiro se algo não fizer sentido: nunca restaura pela metade. */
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
  if (typeof parsed.version !== 'number' || parsed.version > SCHEMA_VERSION) {
    throw new Error('Este backup veio de uma versão mais nova do app. Atualize a página e tente de novo.');
  }
  const db = emptyDatabase();
  for (const name of COLLECTIONS) {
    const docs = parsed.data[name] ?? [];
    const valid = Array.isArray(docs) &&
      docs.every((d) => d && typeof d.id === 'string' && /^[\w-]+$/.test(d.id));
    if (!valid) throw new Error('O backup está incompleto ou foi alterado.');
    (db[name] as unknown[]) = docs;
  }
  const consistent =
    db.entries.every((e) => amountOk(e.amount) && isDate(e.date)) &&
    db.series.every((s) => isMonth(s.startMonth) && s.intervalMonths > 0 && Array.isArray(s.revisions) &&
      s.revisions.length > 0 && s.revisions.every((r) => amountOk(r.amount))) &&
    db.payments.every((p) => amountOk(p.amount) && isMonth(p.invoiceMonth));
  if (!consistent) throw new Error('O backup tem lançamentos inválidos e não foi restaurado.');
  return db;
}

/** Restaurar acrescenta e atualiza; não apaga o que só existe no app. */
export const restoreOps = (db: Database): Op[] =>
  COLLECTIONS.flatMap((collection) =>
    db[collection].map((doc) => ({ type: 'set', collection, doc }) as Op));

/** Aspas e proteção contra fórmulas ao abrir em planilhas. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function exportCsv(ledger: Ledger, months: Month[]): string {
  const header = [
    'Mês', 'Data', 'Tipo', 'Descrição', 'Valor', 'Categoria', 'Responsável', 'Classificação',
    'Pagamento', 'Conta ou cartão', 'Parcela', 'Situação', 'Etiqueta', 'Observações',
  ];
  const rows = months.flatMap((month) => ledger.occurrences(month).map((o) => [
    cell(month), cell(fullDate(o.date)), cell(o.kind === 'income' ? 'Entrada' : 'Saída'), cell(o.description),
    cell((o.amount / 100).toFixed(2).replace('.', ',')),
    cell(ledger.category(o.categoryId)?.name ?? ''), cell(personName(o.person)),
    cell(o.nature ? NATURE_LABEL[o.nature] : ''), cell(o.method ? METHOD_LABEL[o.method] : ''),
    cell(ledger.card(o.cardId)?.name ?? ledger.account(o.accountId)?.name ?? ''),
    cell(o.installment ? `${o.installment.number} de ${o.installment.total}` : ''),
    cell(o.settled ? (o.kind === 'income' ? 'Recebido' : 'Pago') : (o.kind === 'income' ? 'Previsto' : 'Pendente')),
    cell(o.tag), cell(o.notes),
  ].join(';')));
  return `\ufeff${[header.map(cell).join(';'), ...rows].join('\r\n')}`;
}
