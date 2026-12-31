import { AlertCircle, ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { isEmpty, useApp } from '../app/state';
import { addMonths, monthLabel, monthName, monthOf, monthRange, monthShort } from '../domain/dates';
import type { MonthSummary } from '../domain/ledger';
import { formatMoney, formatMoneyShort, formatPercent, sumBy } from '../domain/money';
import { BillRow } from '../ui/BillRow';
import { EntryRow } from '../ui/EntryRow';
import { ExtraSummary } from './ExtraIncome';
import { cx, Empty, Meter, Money, MonthNav, PageHeader } from '../ui/kit';

/** Frase que responde, sem exigir conta de cabeça, se o mês fecha. */
export function Verdict({ s }: { s: MonthSummary }) {
  const negative = s.projected < 0;
  const name = monthName(s.month);
  return (
    <div className="verdict">
      <p>{negative ? `Faltam em ${name}` : s.projected === 0 ? `${name[0].toUpperCase()}${name.slice(1)} fecha no zero` : `Sobram em ${name}`}</p>
      <strong className={cx('num', negative && 'neg')}>{formatMoney(Math.abs(s.projected))}</strong>
      <span className={cx('pill', negative ? 'bad' : 'good')}>
        {negative ? 'Mês negativo' : s.projected === 0 ? 'No limite' : 'Mês positivo'}
      </span>
    </div>
  );
}

/** Entradas e saídas na mesma escala: a parte cheia já aconteceu, a clara ainda falta. */
export function Flow({ s, planned }: { s: MonthSummary; planned?: boolean }) {
  const max = Math.max(s.incomePlanned, s.expensePlanned, 1);
  const lines = [
    { key: 'in', label: planned ? 'Entradas previstas' : 'Entradas', href: '#/entradas', total: s.incomePlanned, done: s.incomeReceived, doneLabel: 'recebidos', left: s.incomePending, leftLabel: 'a receber' },
    { key: 'out', label: planned ? 'Saídas previstas' : 'Saídas', href: '#/saidas', total: s.expensePlanned, done: s.expensePaid, doneLabel: 'pagos', left: s.expensePending, leftLabel: 'a pagar' },
  ];
  return (
    <div className="flow">
      {lines.map((l) => (
        <a key={l.key} href={l.href} className={`flow-line ${l.key}`}>
          <span className="flow-head"><span>{l.label}</span><Money value={l.total} /></span>
          <span className="flow-bar" aria-hidden>
            <i style={{ width: `${(l.done / max) * 100}%` }} />
            <i className="rest" style={{ width: `${(l.left / max) * 100}%` }} />
          </span>
          <span className="flow-foot">
            <span><Money value={l.done} /> {l.doneLabel}</span>
            <span><Money value={l.left} /> {l.leftLabel}</span>
          </span>
        </a>
      ))}
    </div>
  );
}

/** Primeiros passos, enquanto não há nada cadastrado. */
export function Welcome() {
  const { openEditor } = useApp();
  return (
    <section className="panel welcome">
      <h2>Comecem pelo que se repete</h2>
      <p>Com salários, contas fixas e cartões cadastrados, os próximos meses já aparecem preenchidos.</p>
      <ol>
        <li><button className="link" onClick={() => openEditor({ mode: 'new', kind: 'income' })}>Cadastrar um salário</button> como entrada recorrente</li>
        <li><a className="link" href="#/cartoes">Cadastrar os cartões</a> com fechamento e vencimento</li>
        <li><button className="link" onClick={() => openEditor({ mode: 'new', kind: 'expense' })}>Cadastrar uma conta fixa</button>, como aluguel ou financiamento</li>
      </ol>
    </section>
  );
}

export function Overview() {
  const { ledger, month, setMonth, today } = useApp();
  const [showOverdue, setShowOverdue] = useState(false);
  const s = ledger.summary(month);
  const pending = ledger.bills(month).filter((b) => b.pending > 0);
  const incoming = ledger.incomes(month).filter((o) => !o.settled);
  const overdue = month === monthOf(today) ? ledger.overdueBefore(month) : [];
  const goals = ledger.db.goals.filter((g) => !g.archived);
  const ahead = monthRange(addMonths(month, 1), 5).map((m) => ledger.summary(m));
  const aheadMax = Math.max(...ahead.map((a) => Math.max(a.expensePlanned, a.incomePlanned)), 1);

  return (
    <>
      <PageHeader title="Visão geral" scope="all"><MonthNav month={month} today={today} onChange={setMonth} /></PageHeader>

      {isEmpty(ledger.db) ? (
        <Welcome />
      ) : (
        <>
          <section className="hero">
            <Verdict s={s} />
            <Flow s={s} />
            <p className="hero-note">
              Até agora entraram <Money value={s.incomeReceived} /> e saíram <Money value={s.expensePaid} />:
              {' '}saldo realizado de <Money value={s.realized} className={cx('strong', s.realized < 0 && 'neg')} />.
            </p>
          </section>

          {overdue.length > 0 && (
            <section className="notice">
              <button onClick={() => setShowOverdue(!showOverdue)} aria-expanded={showOverdue}>
                <AlertCircle size={18} aria-hidden />
                <span>
                  <strong>{overdue.length === 1 ? '1 conta atrasada' : `${overdue.length} contas atrasadas`} de meses anteriores</strong>
                  {' '}<Money value={sumBy(overdue, (b) => b.pending)} />, fora da conta deste mês
                </span>
                <em>{showOverdue ? 'Ocultar' : 'Ver'}</em>
              </button>
              {showOverdue && <ul className="rows">{overdue.map((b) => <BillRow key={b.id} bill={b} />)}</ul>}
            </section>
          )}

          <div className="columns wide-left">
            <section className="panel">
              <div className="panel-head"><h2>A pagar</h2>{pending.length > 0 && <Money value={s.expensePending} />}</div>
              {pending.length ? (
                <>
                  <ul className="rows">{pending.slice(0, 7).map((b) => <BillRow key={b.id} bill={b} />)}</ul>
                  {pending.length > 7 && <a className="link more" href="#/saidas">Ver as outras {pending.length - 7} <ArrowRight size={14} /></a>}
                </>
              ) : (
                <Empty title={s.expensePlanned ? 'Tudo pago' : 'Nada a pagar'}>
                  {s.expensePlanned ? `As contas de ${monthName(month)} estão em dia.` : `Nenhuma despesa em ${monthName(month)}.`}
                </Empty>
              )}
              {incoming.length > 0 && (
                <>
                  <div className="panel-head sub"><h2>A receber</h2><Money value={s.incomePending} /></div>
                  <ul className="rows">{incoming.slice(0, 4).map((o) => <EntryRow key={o.id} item={o} />)}</ul>
                </>
              )}
            </section>

            <div className="stack">
              <ExtraSummary onlyIfUsed />
              <section className="panel">
                <div className="panel-head"><h2>Próximos meses</h2><a className="link small" href="#/planejamento/futuro">Detalhar</a></div>
                <ul className="ahead">
                  {ahead.map((a) => (
                    <li key={a.month}>
                      <button onClick={() => { setMonth(a.month); location.hash = '#/planejamento'; }} aria-label={`Abrir ${monthLabel(a.month)}`}>
                        <span>{monthShort(a.month)}</span>
                        <span className="ahead-bar" aria-hidden>
                          <i className="cap" style={{ width: `${(a.incomePlanned / aheadMax) * 100}%` }} />
                          <i className={cx('fill', a.projected < 0 && 'over')} style={{ width: `${(a.expensePlanned / aheadMax) * 100}%` }} />
                        </span>
                        <span className="num">{formatMoneyShort(a.expensePlanned)}</span>
                        <span className="muted num">{a.commitment === null ? '—' : formatPercent(a.commitment)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="caption">Já comprometido e quanto isso representa das entradas previstas.</p>
              </section>

              <section className="panel">
                <div className="panel-head"><h2>Metas</h2><a className="link small" href="#/metas">Ver todas</a></div>
                {s.available > 0 && (
                  <p className="save-line">
                    <span><Money value={s.available} className="strong" /> livres para guardar</span>
                    <a className="btn small" href="#/planejamento">Direcionar</a>
                  </p>
                )}
                {goals.length ? (
                  <ul className="goal-lines">
                    {goals.slice(0, 3).map((g) => {
                      const balance = ledger.goalBalance(g);
                      return (
                        <li key={g.id}>
                          <span>{g.name}</span><span className="muted num">{formatPercent(balance / g.target)}</span>
                          <Meter value={balance / g.target} label={g.name} tone={balance >= g.target ? 'good' : 'accent'} />
                        </li>
                      );
                    })}
                  </ul>
                ) : <p className="caption">Criem uma reserva ou um objetivo para acompanhar aqui.</p>}
              </section>
            </div>
          </div>
        </>
      )}
    </>
  );
}
