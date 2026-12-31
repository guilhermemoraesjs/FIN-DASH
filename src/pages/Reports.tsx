import { useMemo, useState } from 'react';
import { useApp } from '../app/state';
import { monthLabel, monthShort } from '../domain/dates';
import { formatMoney, formatPercent } from '../domain/money';
import { buildReport, type MonthRow, type Report } from '../domain/reports';
import { Columns, RankBars } from '../ui/charts';
import { cx, Empty, Money, MonthNav, PageHeader, PersonBadge, Segmented } from '../ui/kit';
import { axisMoney } from './Planning';

function NeedTable({ needs }: { needs: Report['needs'] }) {
  const { essential, other } = needs;
  const rows = [
    ['Essenciais', essential], ['Outras', other],
    ['Total', { planned: essential.planned + other.planned, paid: essential.paid + other.paid, pending: essential.pending + other.pending }],
  ] as const;
  return (
    <table className="data need-table">
      <thead><tr><th /><th>Previsto</th><th>Pago</th><th>Pendente</th></tr></thead>
      <tbody>{rows.map(([label, t]) => (
        <tr key={label}><th>{label}</th><td><Money value={t.planned} /></td><td><Money value={t.paid} /></td><td><Money value={t.pending} /></td></tr>
      ))}</tbody>
    </table>
  );
}

export function Reports() {
  const { ledger, month, setMonth, today } = useApp();
  const [span, setSpan] = useState<'3' | '6' | '12'>('6');
  const report = useMemo(() => buildReport(ledger, month, Number(span)), [ledger, month, span]);
  const { rows, people, drive } = report;
  const chart = (pick: (r: MonthRow) => Record<string, number>) =>
    rows.map((r) => ({ label: monthShort(r.month), title: monthLabel(r.month), values: pick(r) }));
  const balance = report.income - report.expense;
  const money = { format: formatMoney, formatAxis: axisMoney };
  const both = people.gui.expense + people.tati.expense;
  const topIds = report.categories.slice(0, 8);
  const rest = report.categories.slice(8);

  return (
    <>
      <PageHeader title="Relatórios" scope="all"><MonthNav month={month} today={today} onChange={setMonth} /></PageHeader>
      <div className="filters">
        <Segmented<'3' | '6' | '12'> label="Período" value={span} onChange={setSpan}
          options={[{ value: '3', label: '3 meses' }, { value: '6', label: '6 meses' }, { value: '12', label: '12 meses' }]} />
        <span className="muted">até {monthLabel(month).toLowerCase()}, com o que está previsto e o que já aconteceu</span>
      </div>
      {report.income + report.expense === 0 ? (
        <section className="panel"><Empty title="Sem lançamentos neste período">Os relatórios aparecem conforme vocês registram entradas e saídas.</Empty></section>
      ) : (
        <div className="report-grid">
          <section className="panel span">
            <div className="panel-head"><h2>Entradas e saídas</h2></div>
            <p className="lead">
              <Money value={report.income} className="strong" /> em entradas, <Money value={report.expense} className="strong" /> em despesas e {balance < 0 ? 'falta' : 'sobra'} de <Money value={Math.abs(balance)} className={cx('strong', balance < 0 && 'neg')} />.
            </p>
            <Columns title="Entradas e saídas por mês" rows={chart((r) => ({ in: r.incomePlanned, out: r.expensePlanned }))}
              series={[{ key: 'in', label: 'Entradas', color: 'var(--c-in)' }, { key: 'out', label: 'Saídas', color: 'var(--c-out)' }]} {...money} height={230} />
          </section>

          <section className="panel">
            <div className="panel-head"><h2>Saldo de cada mês</h2></div>
            <Columns title="Saldo previsto por mês" rows={chart((r) => ({ v: r.projected }))} negativeColor="var(--c-out)"
              series={[{ key: 'v', label: 'Saldo', color: 'var(--c-in)' }]} {...money} />
          </section>
          <section className="panel">
            <div className="panel-head"><h2>Comprometimento da renda</h2></div>
            <Columns title="Despesas como parte das entradas" rows={chart((r) => ({ v: Math.round((r.commitment ?? 0) * 100) }))}
              series={[{ key: 'v', label: 'Da renda', color: 'var(--c-out)' }]} reference={{ value: 100, label: 'Toda a renda, 100%' }}
              format={(v) => `${v}%`} formatAxis={(v) => `${v}%`} />
          </section>

          <section className="panel">
            <div className="panel-head"><h2>Despesas por categoria</h2></div>
            <RankBars format={formatMoney} rows={[
              ...topIds.map((c) => ({ id: c.category.id, label: c.category.name, value: c.amount, note: formatPercent(c.share) })),
              ...(rest.length ? [{ id: 'rest', label: `Outras ${rest.length} categorias`, value: rest.reduce((t, c) => t + c.amount, 0), note: formatPercent(rest.reduce((t, c) => t + c.share, 0)) }] : []),
            ]} />
          </section>
          <section className="panel">
            <div className="panel-head"><h2>Gui e Tati</h2></div>
            <table className="data people-table">
              <thead><tr><th /><th><PersonBadge id="gui" /></th><th><PersonBadge id="tati" /></th></tr></thead>
              <tbody>
                <tr><th>Entradas</th><td><Money value={people.gui.income} /></td><td><Money value={people.tati.income} /></td></tr>
                <tr><th>Despesas</th><td><Money value={people.gui.expense} /></td><td><Money value={people.tati.expense} /></td></tr>
                <tr><th>Parte das despesas</th><td className="num">{both ? formatPercent(people.gui.expense / both) : '—'}</td><td className="num">{both ? formatPercent(people.tati.expense / both) : '—'}</td></tr>
                <tr><th>Maior categoria</th><td>{people.gui.categories[0]?.category.name ?? '—'}</td><td>{people.tati.categories[0]?.category.name ?? '—'}</td></tr>
              </tbody>
            </table>
            <Columns title="Despesas por responsável" rows={chart((r) => ({ gui: r.people.gui.expense, tati: r.people.tati.expense }))}
              series={[{ key: 'gui', label: 'Gui', color: 'var(--c-gui)' }, { key: 'tati', label: 'Tati', color: 'var(--c-tati)' }]} {...money} height={170} />
          </section>

          <section className="panel">
            <div className="panel-head"><h2>Fixas e variáveis</h2></div>
            <Columns stacked title="Despesas fixas e variáveis por mês" rows={chart((r) => ({ f: r.fixed, v: r.variable }))}
              series={[{ key: 'f', label: 'Fixas', color: 'var(--c-fixed)' }, { key: 'v', label: 'Variáveis e pontuais', color: 'var(--c-variable)' }]} {...money} />
          </section>
          <section className="panel">
            <div className="panel-head"><h2>Essenciais e outras</h2></div>
            <div className="table-scroll"><NeedTable needs={report.needs} /></div>
            <Columns stacked title="Despesas essenciais e outras por mês" rows={chart((r) => ({ e: r.needs.essential.planned, o: r.needs.other.planned }))}
              series={[{ key: 'e', label: 'Essenciais', color: 'var(--c-fixed)' }, { key: 'o', label: 'Outras', color: 'var(--c-variable)' }]} {...money} />
          </section>
          <section className="panel">
            <div className="panel-head"><h2>Gastos no cartão</h2></div>
            <Columns title="Faturas por mês" rows={chart((r) => ({ v: r.card }))}
              series={[{ key: 'v', label: 'Faturas', color: 'var(--c-out)' }]} {...money} height={170} />
            {report.cards.length > 1 && <RankBars format={formatMoney} rows={report.cards.map((c) => ({ id: c.id, label: c.name, value: c.amount }))} />}
          </section>

          {drive.gross + drive.uberFuel + drive.fuel > 0 && (
            <section className="panel">
              <div className="panel-head"><h2>Uber e gasolina</h2></div>
              <Columns title="Ganho bruto do Uber e abastecimentos por mês" rows={chart((r) => ({ u: r.drive.gross, f: r.drive.fuel }))}
                series={[{ key: 'u', label: 'Uber, bruto', color: 'var(--c-in)' }, { key: 'f', label: 'Abastecimentos', color: 'var(--c-out)' }]} {...money} height={170} />
              <dl className="facts">
                <div><dt>Uber, bruto</dt><dd><Money value={drive.gross} /></dd></div>
                <div><dt>Gasolina usada no Uber</dt><dd><Money value={drive.uberFuel} /></dd></div>
                <div className="total"><dt>Uber, líquido estimado</dt><dd><Money value={drive.gross - drive.uberFuel} /></dd></div>
                <div><dt>Total abastecido</dt><dd><Money value={drive.fuel} /></dd></div>
              </dl>
              <p className="caption">
                Nada aqui soma de novo: o bruto já está nas entradas e os abastecimentos, nas despesas.
                {drive.onCard && ' Este painel usa a data do abastecimento; no cartão, a despesa pesa no mês da fatura.'}
              </p>
            </section>
          )}
          {report.sources.length > 0 && (
            <section className="panel">
              <div className="panel-head"><h2>Entradas por fonte</h2></div>
              <RankBars format={formatMoney} rows={report.sources.map((c) => ({ id: c.category.id, label: c.category.name, value: c.amount, note: formatPercent(c.share), color: 'var(--c-in)' }))} />
            </section>
          )}
          {report.names.length > 0 && (
            <section className="panel">
              <div className="panel-head"><h2>Maiores despesas por nome</h2></div>
              <RankBars format={formatMoney} rows={report.names.slice(0, 8).map((n) => ({ id: n.id, label: n.name, value: n.amount }))} />
            </section>
          )}
          {report.tags.length > 0 && (
            <section className="panel">
              <div className="panel-head"><h2>Por etiqueta</h2></div>
              <RankBars format={formatMoney} rows={report.tags.map((t) => ({ id: t.tag, label: t.tag, value: t.amount }))} />
            </section>
          )}
        </div>
      )}
    </>
  );
}
