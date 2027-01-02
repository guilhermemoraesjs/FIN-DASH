import { CloudOff, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { usePublishedVersion } from '../app/build';
import { useApp } from '../app/state';
import { fullDate, isDate, isMonth, monthLabel, monthName } from '../domain/dates';
import { ACCOUNT_LABEL, GOAL_LABEL, METHOD_LABEL, NATURE_LABEL, NEED_LABEL, PURCHASE_LABEL } from '../domain/labels';
import type { Ledger } from '../domain/ledger';
import type { Change, Difference } from '../domain/merge';
import { formatLiters } from '../domain/fuel';
import { formatMoney } from '../domain/money';
import { personName, type Card, type Doc, type Entry, type Series } from '../domain/types';
import { Sheet } from './kit';
import { describeOutcome } from './Restore';

/** Avisos que valem para o app inteiro: conexão, conflitos e restauração incompleta. */
export function Notices() {
  const { status, store, notify } = useApp();
  const [open, setOpen] = useState(false);
  const { sync, pending, problems, restore } = status;
  const published = usePublishedVersion();
  const finish = (mode: 'apply' | 'undo') => store.finishRestore(mode).then(
    (outcome) => {
      if (outcome.result === 'undone' && mode === 'undo') notify('Restauração desfeita. Os dados voltaram ao que eram.');
      else notify(describeOutcome(outcome).text, describeOutcome(outcome).tone);
    },
    (error: Error) => notify(error.message, 'error'));
  return (
    <>
      {sync === 'offline' && (
        <p className="offline" role="status"><CloudOff size={14} aria-hidden /> {store.durable
          ? 'Sem conexão. O que você registrar será enviado depois.'
          : 'Sem conexão. Não feche esta aba antes de tudo ser enviado.'}
          {pending > 0 && ` ${pending === 1 ? '1 alteração esperando.' : `${pending} alterações esperando.`}`}</p>
      )}
      {published && (
        <div className="banner" role="status">
          <span>A versão {published} do FIN-DASH está disponível.</span>
          <button className="btn" onClick={() => location.reload()}>Atualizar</button>
        </div>
      )}
      {restore?.step === 'running' && (
        <p className="banner" role="status">{restore.mode === 'undo' ? 'Desfazendo a restauração' : 'Restaurando backup'}. Não feche o app.</p>
      )}
      {restore?.step === 'stopped' && (
        <div className="banner bad" role="alert">
          <TriangleAlert size={18} aria-hidden />
          <span>Uma restauração de backup parou no meio, e os totais podem estar errados.</span>
          <button className="btn" onClick={() => void finish('apply')}>Terminar</button>
          <button className="btn" onClick={() => void finish('undo')}>Desfazer</button>
        </div>
      )}
      {restore?.step === 'elsewhere' && (
        <div className="banner bad" role="alert">
          <TriangleAlert size={18} aria-hidden />
          <span>{personName(restore.by)} começou uma restauração de backup que ainda não terminou. Os totais podem estar errados até ela ser concluída naquele aparelho, ou até o mesmo arquivo ser restaurado aqui.</span>
        </div>
      )}
      {problems.length > 0 && (
        <div className="banner bad" role="alert">
          <TriangleAlert size={18} aria-hidden />
          <span>{problems.length === 1 ? 'Uma alteração sua precisa de decisão.' : `${problems.length} alterações suas precisam de decisão.`} Ela ainda não foi gravada.</span>
          <button className="btn" onClick={() => setOpen(true)}>Resolver</button>
        </div>
      )}
      {open && problems[0] && <Decide key={problems[0].id} change={problems[0]} left={problems.length} onClose={() => setOpen(false)} />}
    </>
  );
}

function Decide({ change, left, onClose }: { change: Change; left: number; onClose(): void }) {
  const { ledger, store } = useApp();
  const problem = change.problem!;
  const deleting = problem.kind === 'edited' && problem.differences.some((d) => d.mine === null);
  const labels = {
    edited: deleting ? ['Apagar assim mesmo', 'Manter'] : ['Usar a minha', 'Manter a atual'],
    deleted: ['Gravar mesmo assim', 'Deixar apagado'],
    check: ['Gravar mesmo assim', 'Descartar a minha'],
    rejected: ['Tentar de novo', 'Descartar a minha'],
  }[problem.kind];
  const decide = (choice: 'mine' | 'theirs') => {
    store.resolve(change.id, choice);
    if (left === 1) onClose();
  };
  const [first] = change.parts;
  return (
    <Sheet title={nameOf(first?.after ?? first?.before ?? null, ledger) || change.label} onClose={onClose}
      footer={<>
        <button className="btn grow" onClick={() => decide('theirs')}>{labels[1]}</button>
        {problem.canForce && <button className="btn primary grow" onClick={() => decide('mine')}>{labels[0]}</button>}
      </>}>
      <p>{deleting ? 'Você apagou isto, mas o registro foi alterado em outro aparelho enquanto isso.' : problem.message}</p>
      {problem.kind === 'edited' && problem.differences.map((d) => <Compare key={d.part} change={change} difference={d} />)}
      {problem.kind === 'edited' && !deleting && change.parts.length === 1 && problem.differences[0].fields.length > 0 && (
        <p className="caption">O que cada um mudou em outros campos é mantido nos dois casos.</p>
      )}
      {left > 1 && <p className="caption">Depois desta, {left === 2 ? 'falta 1' : `faltam ${left - 1}`}.</p>}
    </Sheet>
  );
}

function Compare({ change, difference }: { change: Change; difference: Difference }) {
  const { ledger } = useApp();
  const { theirs, fields } = difference;
  const mine = change.parts[difference.part].after;
  if (!mine || !theirs) return null;
  const shown = fields.length ? fields : ['amount'];
  return (
    <table className="compare">
      <thead><tr><th scope="col">{change.parts.length > 1 ? nameOf(mine, ledger) : ''}</th><th scope="col">A sua</th><th scope="col">Atual</th></tr></thead>
      <tbody>
        {shown.map((f) => (
          <tr key={f}><th scope="row">{FIELD[f] ?? f}</th><td>{show(f, mine, ledger)}</td><td>{show(f, theirs, ledger)}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

const FIELD: Record<string, string> = {
  description: 'Nome', name: 'Nome', amount: 'Valor', person: 'Responsável', categoryId: 'Categoria', notes: 'Observações',
  tag: 'Etiqueta', nature: 'Tipo', method: 'Pagamento', date: 'Data', settled: 'Situação', skipped: 'Situação', revisions: 'Repetição',
  limit: 'Limite', closingDay: 'Datas', institution: 'Instituição', active: 'Situação', color: 'Cor', type: 'Tipo', target: 'Valor desejado',
  need: 'Classificação', extra: 'Renda extra', costs: 'Custos', fuel: 'Gasolina do dia', liters: 'Litros', goal: 'Meta voluntária', split: 'Divisão', uber: 'Meta do Uber',
  shifts: 'Meta de plantões', uberDays: 'Dias de Uber', shiftCount: 'Plantões planejados', shiftValue: 'Valor do plantão',
  initial: 'Já guardado', deadline: 'Prazo', archived: 'Situação', icon: 'Ícone', adjustable: 'Dá para reduzir', month: 'Mês',
  category: 'Categoria', bought: 'Situação', expenseId: 'Despesa',
};

const nameOf = (doc: Doc | null, ledger: Ledger): string => {
  if (!doc) return '';
  if ('description' in doc) return doc.description;
  if ('name' in doc) return doc.name;
  if ('revisions' in doc) return doc.revisions.at(-1)!.description;
  if ('invoiceMonth' in doc) return `Pagamento de ${ledger.card(doc.cardId)?.name ?? 'fatura'}`;
  if ('uberDays' in doc) return `Renda extra de ${monthLabel(doc.id).toLowerCase()}`;
  return ledger.db.goals.find((g) => g.id === doc.goalId)?.name ?? '';
};

function show(field: string, doc: Doc, ledger: Ledger): string {
  const value = (doc as unknown as Record<string, unknown>)[field];
  if (field === 'method') {
    const e = doc as Entry;
    if (e.cardId) return `${ledger.card(e.cardId)?.name ?? 'Cartão'}, ${fullDate(e.date)}, fatura de ${monthName(e.invoiceMonth!)}`;
    const account = ledger.account(e.accountId)?.name;
    return [e.method ? METHOD_LABEL[e.method] : 'Sem conta', account].filter(Boolean).join(', ');
  }
  if (field === 'settled') {
    const e = doc as Entry;
    return e.settled ? `${e.kind === 'income' ? 'Recebido' : 'Pago'} em ${fullDate(e.settledOn!)}` : 'Pendente';
  }
  if (field === 'amount' && 'costs' in doc && doc.costs) return `${formatMoney(doc.amount)}, já sem ${formatMoney(doc.costs)} de custos`;
  if (field === 'fuel' && !value) return 'Não informada';
  if (field === 'liters') return value ? formatLiters(value as number) : 'Não informados';
  if (field === 'need') return value ? NEED_LABEL[value as 'other'] : 'Sugestão da categoria';
  if ('uberDays' in doc) {
    if (field === 'uberDays' || field === 'shiftCount') return String(value);
    if (field === 'split') return `Em ${value === 'percent' ? 'porcentagem' : 'reais'}: Uber ${show('uber', doc, ledger)}, plantões ${show('shifts', doc, ledger)}`;
    if (value === null) return 'Não definido';
    if (doc.split === 'percent' && (field === 'uber' || field === 'shifts')) return `${value}%`;
  }
  if (field === 'skipped') return value ? 'Apagado' : 'Mantido';
  if (field === 'revisions') {
    const { revisions, endIndex, mode } = doc as Series;
    const last = revisions.at(-1)!;
    return `${formatMoney(last.amount)}, dia ${last.day}${mode === 'recurring' && endIndex !== null ? ', com fim' : ''}`;
  }
  if (field === 'closingDay') return `Fecha dia ${(doc as Card).closingDay}, vence dia ${(doc as Card).dueDay}`;
  if (field === 'category') return PURCHASE_LABEL[value as 'home'];
  if (field === 'bought') return value ? 'Comprado' : 'Pendente';
  if (field === 'expenseId') return value ? 'Registrada' : 'Não registrada';
  if (field === 'person' && value === null) return 'Sem responsável';
  if (field === 'person') return personName(value as 'gui');
  if (field === 'categoryId') return ledger.category(value as string)?.name ?? '';
  if (field === 'nature') return NATURE_LABEL[value as 'fixed'] ?? '';
  if (field === 'type') return (ACCOUNT_LABEL as Record<string, string>)[value as string] ?? (GOAL_LABEL as Record<string, string>)[value as string] ?? '';
  if (field === 'active') return value ? 'Em uso' : 'Arquivado';
  if (field === 'archived') return value ? 'Arquivada' : 'Em uso';
  if (typeof value === 'number') return formatMoney(value);
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (isDate(value)) return fullDate(value);
  if (isMonth(value)) return monthLabel(value);
  return String(value ?? '') || 'Vazio';
}
