import { Search } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../app/state';
import { monthLabel, monthName } from '../domain/dates';
import { NATURE_LABEL } from '../domain/labels';
import { formatMoney, sumBy } from '../domain/money';
import { normalize } from '../domain/text';
import type { Nature, Need, Occurrence, PersonId } from '../domain/types';
import { BillRow } from '../ui/BillRow';
import { EntryRow } from '../ui/EntryRow';
import { CategoryIcon } from '../ui/icons';
import { cx, Empty, GroupHead, Meter, Money, MonthNav, PageHeader, PersonBadge, Segmented, Summary } from '../ui/kit';
import { personFilter, progress } from './Incomes';

type Status = 'all' | 'pending' | 'paid';
type Kind = Nature | 'recurring' | 'installments' | 'all';

export function Expenses({ view }: { view: string }) {
  const { month, setMonth, today, openEditor } = useApp();
  const installments = view === 'parcelas';
  return (
    <>
      <PageHeader title="Saídas" scope="all">
        {!installments && <MonthNav month={month} today={today} onChange={setMonth} />}
        <button className="btn primary desktop-only" onClick={() => openEditor({ mode: 'new', kind: 'expense' })}>Nova despesa</button>
      </PageHeader>
      <nav className="tabs" aria-label="Saídas">
        <a href="#/saidas" aria-current={!installments ? 'page' : undefined}>Do mês</a>
        <a href="#/saidas/parcelas" aria-current={installments ? 'page' : undefined}>Parcelamentos</a>
      </nav>
      {installments ? <Installments /> : <MonthExpenses />}
    </>
  );
}

function MonthExpenses() {
  const { ledger, month, openEditor } = useApp();
  const [person, setPerson] = useState<PersonId | 'all'>('all');
  const [status, setStatus] = useState<Status>('all');
  const [kind, setKind] = useState<Kind>('all');
  const [category, setCategory] = useState('all');
  const [need, setNeed] = useState<Need | 'all'>('all');
  const [query, setQuery] = useState('');

  const s = ledger.summary(month);
  const all = ledger.expenses(month);
  const filtering = person !== 'all' || status !== 'all' || kind !== 'all' || category !== 'all' || need !== 'all' || query.trim() !== '';
  const text = normalize(query.trim());
  const matches = (o: Occurrence) =>
    (person === 'all' || o.person === person) &&
    (status === 'all' || o.settled === (status === 'paid')) &&
    (kind === 'all' || (kind === 'recurring' ? o.recurring : kind === 'installments' ? o.installment !== null : o.nature === kind)) &&
    (need === 'all' || ledger.needOf(o) === need) &&
    (category === 'all' || o.categoryId === category) &&
    (!text || normalize(`${o.description} ${o.tag} ${o.notes}`).includes(text));
  const items = all.filter(matches);
  const direct = items.filter((o) => !o.cardId);
  const invoices = ledger.bills(month).filter((b) => b.type === 'invoice');
  const pending = ledger.bills(month).filter((b) => b.pending > 0).length;
  const used = new Set(all.map((o) => o.categoryId));

  if (all.length === 0) {
    return (
      <section className="panel">
        <Empty title={`Nenhuma despesa em ${monthName(month)}`}
          action={<button className="btn primary" onClick={() => openEditor({ mode: 'new', kind: 'expense' })}>Nova despesa</button>}>
          Contas fixas e parcelas cadastradas aparecem sozinhas em cada mês.
        </Empty>
      </section>
    );
  }
  return (
    <>
      <Summary label={`Falta pagar em ${monthName(month)}`} value={s.expensePending} planned={s.expensePlanned} done={s.expensePaid} doneLabel="Pago" tone="out"
        status={progress(s.expensePaid, s.expensePlanned, { none: 'Aguardando pagamentos', some: 'Parte já paga', all: 'Tudo pago' })}
        pending={pending ? `${pending} ${pending === 1 ? 'conta pendente' : 'contas pendentes'}` : null} />
      <div className="filters">
        <label className="search">
          <Search size={16} aria-hidden />
          <input type="search" placeholder="Buscar" aria-label="Buscar despesas" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <Segmented<PersonId | 'all'> label="Responsável" value={person} options={personFilter(person, items.length)} onChange={setPerson} />
        <select aria-label="Situação" value={status} onChange={(e) => setStatus(e.target.value as Status)}>
          <option value="all">Qualquer situação</option><option value="pending">Pendentes</option><option value="paid">Pagas</option>
        </select>
        <select aria-label="Tipo" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          <option value="all">Todos os tipos</option>
          {(Object.keys(NATURE_LABEL) as Nature[]).map((n) => <option key={n} value={n}>{NATURE_LABEL[n]}s</option>)}
          <option value="recurring">Recorrentes</option><option value="installments">Parceladas</option>
        </select>
        <select aria-label="Classificação" value={need} onChange={(e) => setNeed(e.target.value as Need | 'all')}>
          <option value="all">Essenciais e outras</option><option value="essential">Só essenciais</option><option value="other">Só outras</option>
        </select>
        <select aria-label="Categoria" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="all">Todas as categorias</option>
          {ledger.categories.filter((c) => used.has(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>

      {filtering ? (
        <section className="panel list">
          <div className="panel-head">
            <h2>{items.length === 1 ? '1 despesa' : `${items.length} despesas`}</h2><Money value={sumBy(items, (o) => o.amount)} />
          </div>
          {items.length ? <ul className="rows">{items.map((o) => <EntryRow key={o.id} item={o} showCheck={false} />)}</ul>
            : <Empty title="Nada encontrado">Ajuste a busca ou os filtros.</Empty>}
        </section>
      ) : (
        <section className="panel list">
          {direct.length > 0 && (
            <div className="group">
              <GroupHead title="Contas e gastos" count={direct.length} unit={['lançamento', 'lançamentos']} total={sumBy(direct, (o) => o.amount)} />
              <ul className="rows">{direct.map((o) => <EntryRow key={o.id} item={o} />)}</ul>
            </div>
          )}
          {invoices.length > 0 && (
            <div className="group">
              <GroupHead title="Faturas do mês" count={invoices.length} unit={['fatura', 'faturas']} total={sumBy(invoices, (b) => b.amount)} />
              {invoices.map((b) => (
                <div key={b.id} className="invoice-group">
                  <ul className="rows"><BillRow bill={b} /></ul>
                  <details>
                    <summary>{b.invoice.items.length === 1 ? '1 compra' : `${b.invoice.items.length} compras`}</summary>
                    <ul className="rows nested">{b.invoice.items.map((o) => <EntryRow key={o.id} item={o} />)}</ul>
                  </details>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}

function Installments() {
  const { ledger, openEditor } = useApp();
  const [finished, setFinished] = useState(false);
  const plans = ledger.db.series
    .filter((s) => s.mode === 'installments')
    .map((s) => ledger.installmentPlan(s))
    .filter((p) => p.first)
    .sort((a, b) => a.lastMonth.localeCompare(b.lastMonth));
  const open = plans.filter((p) => p.remaining > 0);
  const shown = finished ? plans.filter((p) => p.remaining === 0) : open;
  if (!plans.length) {
    return (
      <section className="panel">
        <Empty title="Nenhuma compra parcelada">Ao cadastrar uma despesa, escolha “Parcelada” e as próximas parcelas são lançadas em cada mês.</Empty>
      </section>
    );
  }
  return (
    <>
      <section className="hero"><div className="verdict"><p>Falta pagar em parcelas</p><strong className="num">{formatMoney(sumBy(open, (p) => p.remainingAmount))}</strong></div></section>
      <div className="filters">
        <Segmented label="Situação" value={finished ? 'done' : 'open'} onChange={(v) => setFinished(v === 'done')}
          options={[{ value: 'open', label: `Em andamento (${open.length})` }, { value: 'done', label: `Quitadas (${plans.length - open.length})` }]} />
      </div>
      <section className="panel">
        {shown.length === 0 && <Empty title={finished ? 'Nenhuma quitada ainda' : 'Tudo quitado'} />}
        <ul className="plans">
          {shown.map((p) => {
            // Abre a próxima parcela pendente, que é a que costuma precisar de ajuste.
            const next = Array.from({ length: p.total - p.series.firstIndex }, (_, i) => p.series.firstIndex + i)
              .map((i) => ledger.occurrence(p.series, i)).find((o) => o && !o.settled) ?? p.first!;
            return (
              <li key={p.series.id}>
                <button onClick={() => openEditor({ mode: 'edit', item: next })}>
                  <CategoryIcon name={ledger.category(next.categoryId)?.icon} />
                  <span className="row-text">
                    <strong>{next.description}</strong>
                    <span><PersonBadge id={next.person} />{next.cardId && <em>{ledger.card(next.cardId)?.name}</em>}<em>até {monthLabel(p.lastMonth).toLowerCase()}</em></span>
                  </span>
                  <span className={cx('plan-side', 'num')}><strong><Money value={p.remainingAmount} /></strong><small>{p.remaining ? `${p.remaining} de ${p.total} pendentes` : `${p.total} pagas`}</small></span>
                  <Meter value={p.paid / p.total} label={`${p.paid} de ${p.total} parcelas pagas`} tone={p.remaining ? 'accent' : 'good'} />
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
