import { CalendarDays, CreditCard } from 'lucide-react';
import { useLayoutEffect, useMemo, useState } from 'react';
import { useApp } from '../app/state';
import { contribute } from '../domain/commands';
import { dateIn, dayLabel, daysInMonth, isDate, monthLabel, monthOf, monthRange, monthShort, monthTiny, weekdayOf } from '../domain/dates';
import { formatMoney, formatMoneyShort, formatPercent, sumBy } from '../domain/money';
import { findAdjustments, monthRow } from '../domain/reports';
import { BillRow } from '../ui/BillRow';
import { Columns } from '../ui/charts';
import { EntryRow } from '../ui/EntryRow';
import { CategoryIcon } from '../ui/icons';
import { cx, Empty, MoneyInput, Money, MonthNav, PageHeader } from '../ui/kit';
import { ExtraIncome, ExtraSummary } from './ExtraIncome';
import { Verdict } from './Overview';

export function Planning({ view, param }: { view: string; param: string }) {
  const { month, setMonth, today } = useApp();
  // Endereço com um dia abre o mês dele, inclusive em outra aba ou ao recarregar.
  useLayoutEffect(() => { if (isDate(param)) setMonth(monthOf(param)); }, [param]);
  const tabs = [
    { id: '', label: 'Mês' }, { id: 'renda', label: 'Renda extra' }, { id: 'futuro', label: 'Próximos meses' }, { id: 'calendario', label: 'Calendário' },
  ];
  return (
    <>
      <PageHeader title="Planejamento"><MonthNav month={month} today={today} onChange={setMonth} /></PageHeader>
      <nav className="tabs" aria-label="Planejamento">
        {tabs.map((t) => (
          <a key={t.id} href={`#/planejamento${t.id && `/${t.id}`}`} aria-current={view === t.id ? 'page' : undefined}>{t.label}</a>
        ))}
      </nav>
      {view === 'renda' ? <ExtraIncome key={month} /> : view === 'futuro' ? <Future /> : view === 'calendario' ? <Calendar key={month + param} day={param} /> : <MonthPlan key={month} />}
    </>
  );
}

function MonthPlan() {
  const { ledger, month } = useApp();
  const s = ledger.summary(month);
  const { essential, other } = ledger.needs(month);
  const rows = [
    { label: 'Entradas', planned: s.incomePlanned, done: s.incomeReceived, left: s.incomePending },
    { label: 'Despesas', planned: s.expensePlanned, done: s.expensePaid, left: s.expensePending },
    { label: 'Essenciais', part: true, planned: essential.planned, done: essential.paid, left: essential.pending },
    { label: 'Outras', part: true, planned: other.planned, done: other.paid, left: other.pending },
  ];
  return (
    <>
      <section className="hero">
        <Verdict s={s} />
        <div className="table-scroll">
          <table className="data plan-table">
            <thead><tr><th /><th>Previsto</th><th>Realizado</th><th>Pendente</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className={cx(r.part && 'part')}><th>{r.label}</th><td data-label="Previsto"><Money value={r.planned} /></td><td data-label="Realizado"><Money value={r.done} /></td><td data-label="Pendente"><Money value={r.left} /></td></tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>Saldo</th>
                <td data-label="Previsto"><Money value={s.projected} className={cx(s.projected < 0 && 'neg')} /></td>
                <td data-label="Realizado"><Money value={s.realized} className={cx(s.realized < 0 && 'neg')} /></td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="hero-note">Cada mês é independente: sobra ou falta não passa para o seguinte.</p>
      </section>
      <ExtraSummary />
      <div className="columns">
        <Surplus />
        <Adjustments />
      </div>
    </>
  );
}

function Surplus() {
  const { ledger, month, today, me, run } = useApp();
  const s = ledger.summary(month);
  const goals = ledger.db.goals.filter((g) => !g.archived);
  const [goalId, setGoalId] = useState(goals[0]?.id ?? '');
  const [amount, setAmount] = useState(Math.max(0, s.available));
  const history = ledger.db.contributions.filter((c) => c.month === month);

  if (s.projected <= 0 && s.allocated === 0) {
    return (
      <section className="panel">
        <div className="panel-head"><h2>{s.projected < 0 ? 'Para cobrir o mês' : 'Excedente'}</h2></div>
        {s.projected < 0 ? (
          <>
            <p>
              Os compromissos somam <Money value={s.expensePlanned} className="strong" /> e as entradas previstas, <Money value={s.incomePlanned} className="strong" />.
              {' '}Faltam <Money value={s.shortfall} className="strong neg" />.
            </p>
            <p className="caption">Vocês podem reduzir gastos ajustáveis, renegociar um vencimento ou incluir uma renda extra.</p>
          </>
        ) : <p className="caption">Quando as entradas previstas superarem as despesas, a sobra aparece aqui para ser direcionada.</p>}
      </section>
    );
  }
  return (
    <section className="panel">
      <div className="panel-head"><h2>Direcionar a sobra</h2></div>
      {s.available < 0 ? (
        <p className="note bad">
          Vocês guardaram <Money value={s.allocated} />, mas a sobra do mês agora é {formatMoney(Math.max(0, s.projected))}. Passou <Money value={-s.available} />.
        </p>
      ) : (
        <p><Money value={s.available} className="strong" /> livres{s.allocated > 0 && <> e <Money value={s.allocated} className="strong" /> já direcionados</>}.</p>
      )}
      {goals.length === 0 ? (
        <p className="caption">Criem uma meta, reserva ou investimento para receber esse valor. <a className="link" href="#/metas">Criar meta</a></p>
      ) : s.available > 0 && (
        <form className="inline-form" onSubmit={(e) => {
          e.preventDefault();
          const goal = goals.find((g) => g.id === goalId)!;
          if (run(() => contribute(goal, { amount, date: today, month, person: me }, ledger), `Guardado em ${goal.name}`)) {
            setAmount(Math.max(0, s.available - amount));
          }
        }}>
          <MoneyInput value={amount} onChange={setAmount} label="Valor a direcionar" />
          <select aria-label="Meta" value={goalId} onChange={(e) => setGoalId(e.target.value)}>
            {goals.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <button className="btn primary">Guardar</button>
        </form>
      )}
      {history.length > 0 && (
        <ul className="mini-list">
          {history.map((c) => (
            <li key={c.id}>
              <span>{ledger.db.goals.find((g) => g.id === c.goalId)?.name}</span>
              <span className="muted">{dayLabel(c.date)}</span><Money value={c.amount} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Adjustments() {
  const { ledger, month, openEditor } = useApp();
  const list = useMemo(() => findAdjustments(ledger, month), [ledger, month]);
  const [cut, setCut] = useState(20);
  const total = sumBy(list, (a) => a.amount);
  const { projected } = ledger.summary(month);
  const saved = Math.round((total * cut) / 100);
  const result = projected + saved;
  return (
    <section className="panel">
      <div className="panel-head"><h2>Onde dá para ajustar</h2>{total > 0 && <Money value={total} />}</div>
      {list.length === 0 ? (
        <p className="caption">Nenhum gasto ajustável em aberto. Em <a className="link" href="#/config">Configurações</a> vocês escolhem quais categorias podem ser reduzidas.</p>
      ) : (
        <>
          <div className="simulator">
            <label htmlFor="cut">Reduzindo {cut}%, economizam <Money value={saved} className="strong" /></label>
            <input id="cut" type="range" min={5} max={100} step={5} value={cut} onChange={(e) => setCut(Number(e.target.value))} />
            <p className="caption">
              {projected >= 0 ? `A sobra iria para ${formatMoney(result)}.`
                : result >= 0 ? `Isso cobre o que falta e ainda sobram ${formatMoney(result)}.`
                  : `Ainda faltariam ${formatMoney(-result)}.`}
            </p>
          </div>
          {list.map((a) => (
            <details key={a.category.id} className="adjust">
              <summary>
                <CategoryIcon name={a.category.icon} size={16} />
                <span>{a.category.name}</span>
                {a.average !== null && a.average > 0 && a.amount > a.average * 1.1 && (
                  <span className="pill warn">{formatPercent(a.amount / a.average - 1)} acima da média</span>
                )}
                <Money value={a.amount} />
              </summary>
              <ul className="mini-list">
                {a.items.map((o) => (
                  <li key={o.id}>
                    <button className="link" onClick={() => openEditor({ mode: 'edit', item: o })}>{o.description}</button>
                    <span className="muted">{dayLabel(o.date)}</span><Money value={o.amount} />
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </>
      )}
    </section>
  );
}

function Future() {
  const { ledger, month, setMonth } = useApp();
  const rows = useMemo(() => monthRange(month, 12).map((m) => ({ ...monthRow(ledger, m), installments: sumBy(ledger.expenses(m).filter((o) => o.installment), (o) => o.amount) })), [ledger, month]);
  const withData = rows.filter((r) => r.expensePlanned > 0);
  const negative = rows.filter((r) => r.projected < 0);
  // Mais apertado = menor saldo previsto, e não só a maior despesa.
  const tightest = withData.length ? withData.reduce((a, b) => (b.projected < a.projected ? b : a)) : null;
  const open = (m: string) => { setMonth(m); location.hash = '#/planejamento'; };
  if (!tightest) {
    return <section className="panel"><Empty title="Sem compromissos à frente">Cadastrem contas recorrentes e parcelas para enxergar os próximos meses.</Empty></section>;
  }
  return (
    <>
      <section className="panel">
        <p className="lead">
          {negative.length > 0
            ? <>{negative.length === 1 ? 'Um mês fica' : `${negative.length} meses ficam`} no negativo. O mais apertado é <strong>{monthLabel(tightest.month).toLowerCase()}</strong>, com falta de <Money value={-tightest.projected} className="neg strong" />.</>
            : <>Nenhum mês no negativo. O mais apertado é <strong>{monthLabel(tightest.month).toLowerCase()}</strong>, com sobra de <Money value={tightest.projected} className="strong" />.</>}
        </p>
        <Columns
          title="Entradas previstas e despesas comprometidas nos próximos 12 meses"
          series={[{ key: 'in', label: 'Entradas previstas', color: 'var(--c-in)' }, { key: 'out', label: 'Comprometido', color: 'var(--c-out)' }]}
          rows={rows.map((r) => ({
            label: monthShort(r.month), title: monthLabel(r.month), highlight: r.month === tightest.month,
            values: { in: r.incomePlanned, out: r.expensePlanned },
          }))}
          format={formatMoney} formatAxis={axisMoney} height={230} onSelect={(i) => open(rows[i].month)}
        />
        <p className="caption">Considera entradas e contas recorrentes, parcelas, financiamentos e faturas. Gastos avulsos entram quando forem cadastrados.</p>
      </section>
      <section className="panel">
        <div className="table-scroll">
          <table className="data clickable">
            <thead><tr><th>Mês</th><th>Fixas</th><th>Parcelas</th><th>Cartões</th><th>Total</th><th>Da renda</th><th>Saldo</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.month}>
                  <th><button className="link" onClick={() => open(r.month)}>{monthTiny(r.month)}</button></th>
                  <td><Money value={r.fixed} /></td><td><Money value={r.installments} /></td><td><Money value={r.card} /></td>
                  <td><Money value={r.expensePlanned} className="strong" /></td>
                  <td className="num">{r.commitment === null ? '—' : formatPercent(r.commitment)}</td>
                  <td><Money value={r.projected} className={cx(r.projected < 0 && 'neg')} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="caption">Uma parcela no cartão aparece em “Parcelas” e em “Cartões”; no total ela conta uma vez.</p>
      </section>
    </>
  );
}

/** Eixo compacto em reais: 1.500 → "1,5 mil". */
export const axisMoney = (cents: number): string => {
  const value = cents / 100;
  if (Math.abs(value) >= 1000) return `${(value / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return value.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
};

function Calendar({ day: asked }: { day: string }) {
  const { ledger, month, today } = useApp();
  const bills = ledger.bills(month);
  const incomes = ledger.incomes(month);
  const days = Array.from({ length: daysInMonth(month) }, (_, i) => dateIn(month, i + 1));
  const [selected, setSelected] = useState(days.includes(asked) ? asked : monthOf(today) === month ? today : days[0]);
  const on = (date: string) => ({ bills: bills.filter((b) => b.date === date), incomes: incomes.filter((o) => o.date === date) });
  const day = on(selected);
  return (
    <div className="columns wide-left">
      <section className="panel">
        <div className="calendar" role="group" aria-label={`Calendário de ${monthLabel(month)}`}>
          {['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'].map((d) => <span key={d} className="weekday">{d}</span>)}
          {days.map((date, i) => {
            const { bills: b, incomes: inc } = on(date);
            const out = sumBy(b, (x) => x.amount);
            const received = sumBy(inc, (x) => x.amount);
            const label = [dayLabel(date), received && `entradas ${formatMoney(received)}`, out && `saídas ${formatMoney(out)}`].filter(Boolean).join(', ');
            return (
              <button key={date} aria-label={label} aria-pressed={date === selected}
                className={cx('day', date === today && 'today', date === selected && 'on')}
                style={i === 0 ? { gridColumnStart: weekdayOf(date) + 1 } : undefined}
                onClick={() => setSelected(date)}>
                <span className="day-number">{i + 1}{b.some((x) => x.type === 'invoice') && <CreditCard size={12} aria-hidden />}</span>
                {received > 0 && <span className="day-in num"><i />{formatMoneyShort(received)}</span>}
                {out > 0 && <span className="day-out num"><i />{formatMoneyShort(out)}</span>}
              </button>
            );
          })}
        </div>
        <ul className="legend"><li><i style={{ background: 'var(--c-in)' }} />Entradas</li><li><i style={{ background: 'var(--c-out)' }} />Vencimentos</li><li><CreditCard size={12} />Fatura de cartão</li></ul>
      </section>
      <section className="panel">
        <div className="panel-head"><h2>{dayLabel(selected)}</h2></div>
        {day.bills.length + day.incomes.length === 0
          ? <p className="caption"><CalendarDays size={14} aria-hidden /> Nada previsto para este dia.</p>
          : <ul className="rows">
            {day.incomes.map((o) => <EntryRow key={o.id} item={o} />)}
            {day.bills.map((b) => <BillRow key={b.id} bill={b} />)}
          </ul>}
      </section>
    </div>
  );
}

