import type { ReactNode } from 'react';
import { useApp } from '../app/state';
import { addMonths, dateIn, dayLabel, monthLabel, monthName, monthOf, monthRange, monthShort } from '../domain/dates';
import { extraIncome, uberTotals } from '../domain/extra';
import { formatLiters, formatPrice, fuelMonth, pricePerLiter } from '../domain/fuel';
import { formatMoney, type Cents } from '../domain/money';
import type { Occurrence } from '../domain/types';
import { Columns } from '../ui/charts';
import { CategoryIcon } from '../ui/icons';
import { Empty, GroupHead, Meter, Money, MonthNav, PageHeader } from '../ui/kit';
import { axisMoney } from './Planning';

const MONTHS = 6;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const orDash = (value: Cents | null) => (value === null ? '—' : <Money value={value} />);

/** Abre o formulário curto, no dia de hoje ou no início do mês passado que está na tela. */
export function useQuickAdd() {
  const { month, today, openEditor } = useApp();
  return (kind: 'income' | 'expense') => {
    const date = month < monthOf(today) ? dateIn(month, 1) : today;
    openEditor({ mode: 'new', kind, quick: true, preset: { date } });
  };
}

function LogRow({ item, details, amount }: { item: Occurrence; details: ReactNode; amount: Cents }) {
  const { ledger, openEditor } = useApp();
  return (
    <li className="row">
      {/* O mês de uma repetição tem as próprias opções, que só o formulário completo oferece. */}
      <button className="row-main" onClick={() => openEditor({ mode: 'edit', item, quick: !item.seriesId })}>
        <CategoryIcon name={ledger.category(item.categoryId)?.icon} />
        <span className="row-text">
          <strong>{dayLabel(item.date)}</strong>
          <span>{details}</span>
          {item.notes && <span className="row-notes">{item.notes}</span>}
        </span>
        <Money value={amount} className="row-amount" />
      </button>
    </li>
  );
}

export function Uber() {
  const { ledger, month, setMonth, today } = useApp();
  const quickAdd = useQuickAdd();
  const add = () => quickAdd('income');
  const { uber } = extraIncome(ledger, month);
  const name = monthName(month);
  const done = uber.items.filter((o) => o.settled).reverse();
  const pending = uber.items.filter((o) => !o.settled);
  const months = monthRange(addMonths(month, 1 - MONTHS), MONTHS).reverse()
    .map((m) => ({ month: m, ...uberTotals(ledger, m) })).filter((m) => m.worked.size > 0);
  const row = (o: Occurrence) => {
    const fuel = (o.fuel ?? 0) + (o.costs ?? 0);
    const gross = o.amount + (o.costs ?? 0);
    return <LogRow key={o.id} item={o} amount={gross} details={fuel
      ? <><em>Gasolina <Money value={fuel} /></em><em>Líquido <Money value={gross - fuel} /></em></> : <em>Sem gasolina informada</em>} />;
  };
  return (
    <>
      <PageHeader title="Uber" scope="gui">
        <MonthNav month={month} today={today} onChange={setMonth} />
        <button className="btn primary desktop-only" onClick={add}>Registrar dia</button>
      </PageHeader>
      {uber.items.length === 0 ? (
        <section className="panel">
          <Empty title={`Nenhum dia de Uber em ${name}`} action={<button className="btn primary" onClick={add}>Registrar dia</button>}>
            Informe o valor bruto e, se quiser, a gasolina usada. O ganho aparece sozinho em Entradas.
          </Empty>
        </section>
      ) : (
        <>
          <section className="hero">
            <div className="verdict">
              <p>Líquido estimado em {name}</p>
              <strong className="num">{formatMoney(uber.net)}</strong>
              <span className="pill">{plural(uber.daysWorked, 'dia trabalhado', 'dias trabalhados')}</span>
            </div>
            <dl className="facts">
              <div><dt>Total bruto</dt><dd><Money value={uber.gross} /></dd></div>
              <div><dt>Gasolina usada no trabalho</dt><dd><Money value={uber.costs} /></dd></div>
              <div className="total"><dt>Ganho líquido estimado</dt><dd><Money value={uber.net} /></dd></div>
              <div><dt>Média bruta por dia</dt><dd>{orDash(uber.average)}</dd></div>
              <div><dt>Média líquida por dia</dt><dd>{orDash(uber.netAverage)}</dd></div>
            </dl>
            <p className="hero-note">Em Entradas conta o valor bruto. A gasolina daqui é só informativa: o gasto real é cada <a className="link" href="#/gasolina">abastecimento</a>.</p>
          </section>
          {uber.target > 0 && (
            <section className="panel">
              <div className="panel-head"><h2>Meta do Uber</h2><a className="link small" href="#/planejamento/renda">Renda extra</a></div>
              <p className="activity-amount"><strong><Money value={uber.received} /></strong><span className="muted">de <Money value={uber.target} /> brutos</span></p>
              <Meter value={uber.received / uber.target} label="Meta do Uber" tone={uber.missing ? 'accent' : 'good'} />
            </section>
          )}
          <div className="columns">
            <section className="panel list">
              {done.length > 0 && (
                <div className="group">
                  <GroupHead title="Dias trabalhados" count={done.length} unit={['registro', 'registros']} total={uber.gross} />
                  <ul className="rows">{done.map(row)}</ul>
                </div>
              )}
              {pending.length > 0 && (
                <div className="group">
                  <div className="panel-head"><h2>A receber</h2></div>
                  <ul className="rows">{pending.map(row)}</ul>
                  <p className="caption">Fora dos totais até ser marcado como recebido em Entradas.</p>
                </div>
              )}
            </section>
            {months.length > 0 && (
              <section className="panel">
                <div className="panel-head"><h2>Mês a mês</h2></div>
                <div className="table-scroll">
                  <table className="data">
                    <thead><tr><th>Mês</th><th>Dias</th><th>Bruto</th><th>Gasolina</th><th>Líquido</th></tr></thead>
                    <tbody>{months.map((m) => (
                      <tr key={m.month}>
                        <th><button className="link" title={monthLabel(m.month)} onClick={() => setMonth(m.month)}>{monthShort(m.month)}</button></th>
                        <td className="num">{m.worked.size}</td><td><Money value={m.gross} /></td><td><Money value={m.costs} /></td><td><Money value={m.net} /></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
        </>
      )}
    </>
  );
}

export function Fuel() {
  const { ledger, month, setMonth, today } = useApp();
  const quickAdd = useQuickAdd();
  const add = () => quickAdd('expense');
  const fuel = fuelMonth(ledger, month);
  const name = monthName(month);
  const previous = addMonths(month, -1);
  const months = monthRange(addMonths(month, 1 - MONTHS), MONTHS).map((m) => ({ month: m, ...fuelMonth(ledger, m) }));
  const change = fuel.total - months[MONTHS - 2].total;
  const row = (o: Occurrence) => {
    const invoice = o.cardId ? ledger.card(o.cardId)?.name : null;
    return <LogRow key={o.id} item={o} amount={o.amount} details={(
      <>
        {o.liters ? <><em>{formatLiters(o.liters)}</em><em>{formatPrice(pricePerLiter(o.amount, o.liters))}</em></> : <em>Sem litros</em>}
        {invoice && <em>{invoice}, fatura de {monthName(o.month)}</em>}
      </>
    )} />;
  };
  return (
    <>
      <PageHeader title="Gasolina" scope="gui">
        <MonthNav month={month} today={today} onChange={setMonth} />
        <button className="btn primary desktop-only" onClick={add}>Registrar abastecimento</button>
      </PageHeader>
      {fuel.items.length + fuel.planned.length === 0 ? (
        <section className="panel">
          <Empty title={`Nenhum abastecimento em ${name}`} action={<button className="btn primary" onClick={add}>Registrar abastecimento</button>}>
            Cada abastecimento vira uma despesa do Gui e aparece sozinho em Saídas.
          </Empty>
        </section>
      ) : (
        <section className="hero">
          <div className="verdict">
            <p>Gasto em {name}</p>
            <strong className="num">{formatMoney(fuel.total)}</strong>
            <span className="pill">{plural(fuel.items.length, 'abastecimento', 'abastecimentos')}</span>
          </div>
          <dl className="facts">
            <div><dt>Média por abastecimento</dt><dd>{orDash(fuel.average)}</dd></div>
            {fuel.price !== null && (
              <>
                <div><dt>Litros informados</dt><dd className="num">{formatLiters(fuel.liters)}</dd></div>
                <div><dt>Preço médio</dt><dd className="num">{formatPrice(fuel.price)}</dd></div>
              </>
            )}
            <div><dt>Usado no Uber</dt><dd><Money value={fuel.uber} /></dd></div>
            {fuel.rest >= 0
              ? <div><dt>Outros usos</dt><dd><Money value={fuel.rest} /></dd></div>
              : <div><dt>Uber acima do abastecido</dt><dd><Money value={-fuel.rest} /></dd></div>}
          </dl>
          <p className="hero-note">
            {fuel.rest < 0 ? 'Parte da gasolina do Uber pode ter vindo de um abastecimento do mês anterior.'
              : <>O valor usado no Uber vem dos <a className="link" href="#/uber">dias trabalhados</a> e já está dentro do total.</>}
          </p>
        </section>
      )}
      {(fuel.items.length + fuel.planned.length > 0 || months.some((m) => m.total > 0)) && (
        <div className="columns">
          {fuel.items.length + fuel.planned.length > 0 && (
            <section className="panel list">
              {fuel.items.length > 0 && (
                <div className="group">
                  <GroupHead title="Abastecimentos" count={fuel.items.length} unit={['registro', 'registros']} total={fuel.total} />
                  <ul className="rows">{fuel.items.map(row)}</ul>
                </div>
              )}
              {fuel.planned.length > 0 && (
                <div className="group">
                  <div className="panel-head"><h2>Ainda não pagos</h2></div>
                  <ul className="rows">{fuel.planned.map(row)}</ul>
                  <p className="caption">Fora dos totais até serem marcados como pagos em Saídas.</p>
                </div>
              )}
            </section>
          )}
          {months.some((m) => m.total > 0) && (
            <section className="panel">
              <div className="panel-head"><h2>Mês a mês</h2></div>
              <p className="lead">
                {change === 0 ? <>O mesmo gasto de {monthName(previous)}.</>
                  : <><Money value={Math.abs(change)} className="strong" /> a {change > 0 ? 'mais' : 'menos'} que em {monthName(previous)}.</>}
              </p>
              <Columns title="Gasto com gasolina por mês" series={[{ key: 'v', label: 'Gasolina', color: 'var(--c-out)' }]}
                rows={months.map((m) => ({ label: monthShort(m.month), title: monthLabel(m.month), values: { v: m.total }, highlight: m.month === month }))}
                format={formatMoney} formatAxis={axisMoney} />
            </section>
          )}
        </div>
      )}
    </>
  );
}
