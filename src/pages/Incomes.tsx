import { useState } from 'react';
import { useApp } from '../app/state';
import { monthName } from '../domain/dates';
import { sumBy } from '../domain/money';
import type { PersonId } from '../domain/types';
import { EntryRow } from '../ui/EntryRow';
import { Empty, Money, MonthNav, PageHeader, Segmented } from '../ui/kit';

export const PERSON_FILTER = [
  { value: 'all' as const, label: 'Todos' },
  { value: 'gui' as const, label: 'Gui' },
  { value: 'tati' as const, label: 'Tati' },
];

export function Totals(props: { items: { label: string; value: number }[] }) {
  return (
    <dl className="totals">
      {props.items.map((i) => <div key={i.label}><dt>{i.label}</dt><dd><Money value={i.value} /></dd></div>)}
    </dl>
  );
}

export function Incomes() {
  const { ledger, month, setMonth, today, openEditor } = useApp();
  const [person, setPerson] = useState<PersonId | 'all'>('all');
  const [source, setSource] = useState('all');
  const all = ledger.incomes(month);
  const sources = ledger.categories.filter((c) => all.some((o) => o.categoryId === c.id));
  // A fonte escolhida pode não existir no mês seguinte.
  const chosen = sources.some((c) => c.id === source) ? source : 'all';
  const items = all.filter((o) => (person === 'all' || o.person === person) && (chosen === 'all' || o.categoryId === chosen));
  const groups = [
    { title: 'A receber', items: items.filter((o) => !o.settled) },
    { title: 'Recebido', items: items.filter((o) => o.settled) },
  ];
  const total = sumBy(items, (o) => o.amount);
  const received = sumBy(groups[1].items, (o) => o.amount);
  const add = () => openEditor({ mode: 'new', kind: 'income' });
  return (
    <>
      <PageHeader title="Entradas">
        <MonthNav month={month} today={today} onChange={setMonth} />
        <button className="btn primary desktop-only" onClick={add}>Nova entrada</button>
      </PageHeader>
      <Totals items={[
        { label: 'Previsto no mês', value: total },
        { label: 'Recebido', value: received },
        { label: 'A receber', value: total - received },
      ]} />
      <div className="filters"><Segmented<PersonId | 'all'> label="Responsável" value={person} options={PERSON_FILTER} onChange={setPerson} />
        {sources.length > 1 && (
          <select aria-label="Fonte" value={chosen} onChange={(e) => setSource(e.target.value)}>
            <option value="all">Todas as fontes</option>
            {sources.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </div>
      {items.length === 0 ? (
        <section className="panel">
          <Empty title={`Nenhuma entrada em ${monthName(month)}`} action={<button className="btn primary" onClick={add}>Nova entrada</button>}>
            Salários podem ser recorrentes: basta cadastrar uma vez.
          </Empty>
        </section>
      ) : (
        <section className="panel">
          {groups.filter((g) => g.items.length).map((g) => (
            <div key={g.title} className="group">
              <div className="panel-head"><h2>{g.title}</h2><Money value={sumBy(g.items, (o) => o.amount)} /></div>
              <ul className="rows">{g.items.map((o) => <EntryRow key={o.id} item={o} />)}</ul>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
