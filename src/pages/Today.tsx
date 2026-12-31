import { ArrowRight, ChevronDown } from 'lucide-react';
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { isEmpty, useApp } from '../app/state';
import { longDay, monthLabel, monthName, monthOf } from '../domain/dates';
import { extraIncome } from '../domain/extra';
import type { Bill, NeedTotal } from '../domain/ledger';
import { formatMoney, formatPercent, sumBy, type Cents } from '../domain/money';
import { agenda, alerts, health, incoming, pendingOf, people, type Health } from '../domain/today';
import type { Occurrence } from '../domain/types';
import { BillRow } from '../ui/BillRow';
import { EntryRow } from '../ui/EntryRow';
import { cx, Meter, Money, PageHeader, PersonBadge } from '../ui/kit';
import { Flow, Welcome } from './Overview';

/** Sempre o dia e o mês atuais. Passar por aqui traz as outras telas de volta ao mês atual. */
export function Today() {
  const { ledger, today, setMonth } = useApp();
  useLayoutEffect(() => setMonth(monthOf(today)), [today]);
  return (
    <>
      <PageHeader title="Hoje" subtitle={longDay(today)} />
      {isEmpty(ledger.db) ? <Welcome /> : (
        <div className="today">
          <Agenda />
          <div className="stack"><Alerts /><Month /><Incomes /></div>
          <div className="stack"><Needs /><People /></div>
        </div>
      )}
    </>
  );
}

const LATE_ROWS = 5;

function Agenda() {
  const { ledger } = useApp();
  const [all, setAll] = useState(false);
  const a = agenda(ledger);
  const dueToday = a.today.filter((b) => b.pending > 0).length;
  const status = [
    a.late.length > 0 && `${a.late.length} ${a.late.length === 1 ? 'atrasada' : 'atrasadas'}`,
    dueToday > 0 && `${dueToday} ${dueToday === 1 ? 'vence' : 'vencem'} hoje`,
  ].filter(Boolean).join(', ');
  return (
    <section className="panel agenda">
      <div className="verdict">
        <p>{a.due > 0 ? 'Para pagar até hoje' : 'Contas até hoje'}</p>
        <strong className="num">{a.due > 0 ? formatMoney(a.due) : 'Em dia'}</strong>
        <span className={cx('pill', a.late.length > 0 ? 'bad' : a.due > 0 ? 'warn' : 'good')}>
          {status || (a.today.length ? 'Tudo de hoje já foi pago' : 'Nada para pagar hoje')}
        </span>
      </div>
      <Group title="Atrasadas" bills={all ? a.late : a.late.slice(0, LATE_ROWS)} total={pendingOf(a.late)} late>
        {a.late.length > LATE_ROWS && (
          <button className="link more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Mostrar menos' : `Ver as outras ${a.late.length - LATE_ROWS}`}</button>
        )}
        {a.lateBefore > 0 && <p className="caption"><Money value={a.lateBefore} /> são de meses anteriores e ficam fora da conta deste mês.</p>}
      </Group>
      <Group title="Hoje" bills={a.today} total={pendingOf(a.today)} />
      <Group title="Amanhã" bills={a.tomorrow} total={pendingOf(a.tomorrow)} />
      <a className="link more" href="#/planejamento/calendario">Ver o calendário <ArrowRight size={14} aria-hidden /></a>
    </section>
  );
}

function Group(props: { title: string; bills: Bill[]; total: Cents; late?: boolean; children?: ReactNode }) {
  if (!props.bills.length) return null;
  return (
    <div className="group">
      <div className="panel-head">
        <h2 className={cx(props.late && 'neg')}>{props.title}</h2>
        {props.total > 0 ? <Money value={props.total} /> : <span className="muted small">Pago</span>}
      </div>
      <ul className="rows">{props.bills.map((b) => <BillRow key={b.id} bill={b} agenda />)}</ul>
      {props.children}
    </div>
  );
}

function Alerts() {
  const { ledger } = useApp();
  const list = alerts(ledger);
  if (!list.length) return null;
  return (
    <section className="panel">
      <div className="panel-head"><h2>Atenção</h2></div>
      <ul className="mini-list">
        {list.map((a) => (
          <li key={a.id}>
            <span><strong>{a.title}</strong><br /><span className="muted">{a.detail}</span></span>
            <a className="link small" href={a.href} aria-label={`${a.action}: ${a.title}`}>{a.action}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Month() {
  const { ledger } = useApp();
  const s = health(ledger);
  const label = monthLabel(s.month).split(' ')[0];
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{label}</h2>
        <a className="link small" href="#/inicio">Ver o mês</a>
      </div>
      <Flow s={s} planned />
      <dl className="facts">
        <div><dt>Dinheiro recebido</dt><dd><Money value={s.incomeReceived} /></dd></div>
        <div><dt>Já pago</dt><dd><Money value={-s.expensePaid} /></dd></div>
        {s.saved !== 0 && <div><dt>{s.saved > 0 ? 'Guardado em metas' : 'Retirado de metas'}</dt><dd><Money value={-s.saved} /></dd></div>}
        <div><dt>Compromissos restantes</dt><dd><Money value={-s.expensePending} /></dd></div>
        <div className="total"><dt>Disponível após compromissos</dt><dd><Money value={s.free} className={cx(s.free < 0 && 'neg')} /></dd></div>
      </dl>
      <p className="caption">{freeText(s)}</p>
      <dl className="facts">
        <div><dt>Saldo realizado até hoje</dt><dd><Money value={s.realized} className={cx(s.realized < 0 && 'neg')} /></dd></div>
        <div><dt>Saldo previsto no fim do mês</dt><dd><Money value={s.projected} className={cx(s.projected < 0 && 'neg')} /></dd></div>
      </dl>
      <p className="caption">Pelos lançamentos do mês. Não é o saldo do banco.</p>
    </section>
  );
}

function freeText(s: Health): string {
  if (s.free >= 0) return 'O que já entrou cobre todas as contas do mês.';
  const need = `Para cobrir tudo, ainda precisam entrar ${formatMoney(-s.free)}.`;
  return s.incomePending > 0 ? `${need} Há ${formatMoney(s.incomePending)} previstos.` : `${need} Não há mais entradas previstas.`;
}

function Incomes() {
  const { ledger, today } = useApp();
  const list = incoming(ledger);
  const { uber } = extraIncome(ledger, monthOf(today));
  const groups = [
    { title: 'Próximas entradas', items: list.month },
    { title: 'Não recebidas na data', items: list.late },
    { title: list.following[0] ? `Em ${monthName(list.following[0].month)}` : '', items: list.following },
  ].filter((g) => g.items.length);
  if (!groups.length && !list.later && uber.daily === null) return null;
  const pending = (items: Occurrence[]) => sumBy(items, (o) => (o.settled ? 0 : o.amount));
  return (
    <section className="panel">
      {!list.month.length && <div className="panel-head"><h2>Próximas entradas</h2></div>}
      {groups.map((g) => (
        <div className="group" key={g.title}>
          <div className="panel-head"><h2>{g.title}</h2>{pending(g.items) > 0 ? <Money value={pending(g.items)} /> : <span className="muted small">Recebido</span>}</div>
          <ul className="rows">{g.items.map((o) => <EntryRow key={o.id} item={o} />)}</ul>
        </div>
      ))}
      {list.later > 0 && <p className="caption">Mais <Money value={list.later} /> previstos até o fim do mês.</p>}
      {uber.daily !== null && (
        <p className="caption">
          {uber.daysLeft > uber.calendarLeft
            ? <>Uber: faltam <Money value={uber.missing} /> e {uber.calendarLeft === 1 ? 'só resta 1 dia' : `só restam ${uber.calendarLeft} dias`} no mês.</>
            : <>Uber: <Money value={uber.daily} /> por dia em {uber.daysLeft === 1 ? '1 dia planejado' : `${uber.daysLeft} dias planejados`} alcançam a meta.</>}
          {' '}<a className="link" href="#/planejamento/renda">Ver metas</a>
        </p>
      )}
    </section>
  );
}

/** Aberta no computador, recolhida no celular. Depois disso, quem decide é a pessoa. */
function Fold(props: { title: string; children: ReactNode }) {
  const [open] = useState(() => matchMedia('(min-width: 1000px)').matches);
  return (
    <details className="panel fold" open={open}>
      <summary><h2>{props.title}</h2><ChevronDown size={18} aria-hidden /></summary>
      {props.children}
    </details>
  );
}

function Needs() {
  const { ledger, today } = useApp();
  const { essential, other } = ledger.needs(monthOf(today));
  const total = essential.planned + other.planned;
  if (total === 0) return null;
  const line = (label: string, n: NeedTotal) => (
    <li>
      <span>{label}</span><span className="muted"><Money value={n.planned} />, {formatPercent(n.planned / total)}</span>
      <Meter value={n.planned ? n.paid / n.planned : 0} label={`${label}: parte paga`} />
      <span className="muted small"><Money value={n.paid} /> pagos</span>
      <span className="muted small end"><Money value={n.pending} /> a pagar</span>
    </li>
  );
  return (
    <Fold title="Essenciais e outras">
      <ul className="goal-lines">{line('Essenciais', essential)}{line('Outras', other)}</ul>
      <p className="caption">Porcentagem do total de despesas do mês.</p>
    </Fold>
  );
}

function People() {
  const { ledger } = useApp();
  const { gui, tati } = people(ledger);
  const rows = [
    ['Entradas previstas', gui.income, tati.income], ['Despesas previstas', gui.expense, tati.expense],
    ['Ainda a pagar', gui.pending, tati.pending], ['Guardado em metas', gui.saved, tati.saved],
  ] as const;
  if (rows.every(([, a, b]) => a === 0 && b === 0)) return null;
  return (
    <Fold title="Gui e Tati">
      <table className="data people-table">
        <thead><tr><th /><th><PersonBadge id="gui" /></th><th><PersonBadge id="tati" /></th></tr></thead>
        <tbody>{rows.map(([label, a, b]) => <tr key={label}><th>{label}</th><td><Money value={a} /></td><td><Money value={b} /></td></tr>)}</tbody>
      </table>
      <p className="caption">Pelo responsável de cada lançamento, que pode não ser quem pagou.</p>
    </Fold>
  );
}
