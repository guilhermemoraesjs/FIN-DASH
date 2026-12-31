import { useState } from 'react';
import { useApp } from '../app/state';
import { monthName } from '../domain/dates';
import { sumBy } from '../domain/money';
import type { PersonId } from '../domain/types';
import { EntryRow } from '../ui/EntryRow';
import { Empty, GroupHead, MonthNav, PageHeader, Segmented, Summary } from '../ui/kit';

export const PERSON_FILTER = [
  { value: 'all' as const, label: 'Todos' },
  { value: 'gui' as const, label: 'Gui' },
  { value: 'tati' as const, label: 'Tati' },
];

/** Com quantidade no filtro ativo, como em "Todos (4)". */
export const personFilter = (active: PersonId | 'all', count: number) =>
  PERSON_FILTER.map((o) => (o.value === active ? { ...o, count } : o));

export const progress = (done: number, total: number, words: { none: string; some: string; all: string }) =>
  (total > 0 && done >= total ? words.all : done > 0 ? words.some : words.none);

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
      <PageHeader title="Entradas" scope={person}>
        <MonthNav month={month} today={today} onChange={setMonth} />
        <button className="btn primary desktop-only" onClick={add}>Nova entrada</button>
      </PageHeader>
      {all.length > 0 && (
        <Summary label={`A receber em ${monthName(month)}`} value={total - received} planned={total} done={received} doneLabel="Recebido"
          status={progress(received, total, { none: 'Aguardando recebimentos', some: 'Parte já recebida', all: 'Tudo recebido' })}
          pending={groups[0].items.length ? `${groups[0].items.length} ${groups[0].items.length === 1 ? 'lançamento pendente' : 'lançamentos pendentes'}` : null} />
      )}
      <div className="filters"><Segmented<PersonId | 'all'> label="Responsável" value={person} options={personFilter(person, items.length)} onChange={setPerson} />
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
        <section className="panel list">
          {groups.filter((g) => g.items.length).map((g) => (
            <div key={g.title} className="group">
              <GroupHead title={g.title} count={g.items.length} unit={['lançamento', 'lançamentos']} total={sumBy(g.items, (o) => o.amount)} />
              <ul className="rows">{g.items.map((o) => <EntryRow key={o.id} item={o} />)}</ul>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
