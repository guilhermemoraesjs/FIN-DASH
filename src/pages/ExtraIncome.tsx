import { useState } from 'react';
import { useApp } from '../app/state';
import { dateIn, monthName, monthOf } from '../domain/dates';
import { extraIncome, shiftValue, targetsOf, type ExtraMonth } from '../domain/extra';
import { formatMoney, type Cents } from '../domain/money';
import { emptyPlan, SHIFT, UBER } from '../domain/seed';
import type { MonthPlan } from '../domain/types';
import { EntryRow } from '../ui/EntryRow';
import { cx, Field, Meter, Money, MoneyInput, Segmented, Sheet } from '../ui/kit';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const ratio = (part: Cents, whole: Cents) => (whole > 0 ? part / whole : 0);
const toneOf = (received: Cents, target: Cents) => (target > 0 && received >= target ? 'good' as const : 'accent' as const);
const COVERED = 'As receitas previsíveis cobrem as despesas planejadas. Não há necessidade de renda extra.';

/** Resumo do mês, também usado na visão geral. */
export function ExtraSummary({ onlyIfUsed = false }: { onlyIfUsed?: boolean }) {
  const { ledger, month } = useApp();
  const e = extraIncome(ledger, month);
  if (e.expenses + e.predictable + e.target + e.received === 0) return null;
  if (onlyIfUsed && e.target + e.received === 0) return null;
  const lines = [
    { label: 'Uber do Gui', ...e.uber }, { label: 'Plantões da Tati', ...e.shifts },
  ].filter((a) => a.target + a.received > 0);
  return (
    <section className="panel">
      <div className="panel-head"><h2>Renda extra</h2><a className="link small" href="#/planejamento/renda">Detalhar</a></div>
      {e.target === 0 ? <p>{COVERED}</p> : (
        <>
          <p>
            {e.need > 0 && e.need === e.target
              ? <>Para cobrir as despesas de {monthName(month)}, é preciso ganhar <Money value={e.need} className="strong" /> além das receitas previsíveis.</>
              : <>A meta voluntária de {monthName(month)} é de <Money value={e.target} className="strong" />.{e.need === 0 && ' As receitas previsíveis já cobrem as despesas.'}</>}
          </p>
          <ul className="goal-lines">
            <li>
              <span>{e.missing > 0 ? <>Falta gerar <Money value={e.missing} className="strong" /></> : 'Meta alcançada'}</span>
              <span className="muted"><Money value={e.received} /> já recebidos</span>
              <Meter value={ratio(e.received, e.target)} label="Renda extra recebida" tone={toneOf(e.received, e.target)} />
            </li>
          </ul>
        </>
      )}
      {lines.length > 0 && (
        <ul className="goal-lines">
          {lines.map((a) => (
            <li key={a.label}>
              <span>{a.label}</span><span className="muted"><Money value={a.received} />{a.target > 0 && <> de <Money value={a.target} /></>}</span>
              {a.target > 0 && <Meter value={ratio(a.received, a.target)} label={a.label} tone={toneOf(a.received, a.target)} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ExtraIncome() {
  const { ledger, month, status } = useApp();
  const [editing, setEditing] = useState(false);
  const e = extraIncome(ledger, month);
  const name = monthName(month);
  return (
    <>
      {status.limited && (
        <p className="note">Metas, custos, plantões e a escolha entre Essencial e Outras ficam disponíveis quando as novas regras do Firebase forem publicadas. Os totais abaixo já funcionam, com a classificação sugerida por cada categoria.</p>
      )}
      <section className="hero">
        <div className="verdict">
          <p>{e.target === 0 ? 'Renda extra necessária' : e.missing > 0 ? `Falta gerar em ${name}` : `Renda extra de ${name}`}</p>
          <strong className="num">{formatMoney(e.target === 0 ? 0 : e.missing || e.received)}</strong>
          <span className={cx('pill', e.missing > 0 ? 'warn' : 'good')}>
            {e.target === 0 ? 'Mês coberto' : e.missing > 0 ? `${formatMoney(e.received)} já recebidos` : 'Meta alcançada'}
          </span>
        </div>
        <Facts e={e} />
        {e.need === 0 && <p className="hero-note">{COVERED}{e.difference < 0 && <> Sobram <Money value={-e.difference} />.</>}</p>}
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>Divisão da meta</h2>
          {!status.limited && <button className="link small" onClick={() => setEditing(true)}>Definir metas</button>}
        </div>
        <Split e={e} />
      </section>
      <div className="columns">
        <Uber e={e} />
        <Shifts e={e} />
      </div>
      {editing && <PlanForm onClose={() => setEditing(false)} />}
    </>
  );
}

function Facts({ e }: { e: ExtraMonth }) {
  const rows: { label: string; value: Cents; kind?: 'sub' | 'total'; hide?: boolean }[] = [
    { label: 'Despesas essenciais', value: e.essential },
    { label: 'Outras despesas', value: e.other },
    { label: 'Total de despesas', value: e.expenses, kind: 'total' },
    { label: 'Receitas previsíveis', value: e.predictable },
    { label: 'Salário do Gui', value: e.salaries.gui, kind: 'sub' },
    { label: 'Salário da Tati', value: e.salaries.tati, kind: 'sub' },
    { label: 'Outras previsíveis', value: e.salaries.others, kind: 'sub', hide: e.salaries.others === 0 },
    { label: 'Necessidade de renda extra', value: e.need, kind: 'total' },
    { label: 'Meta voluntária', value: e.plan.goal, hide: e.plan.goal === 0 },
    { label: 'Renda extra já recebida', value: e.received },
    { label: 'Registrada, a receber', value: e.expected, hide: e.expected === 0 },
    { label: 'Falta gerar', value: e.missing, kind: 'total' },
  ];
  return (
    <dl className="facts">
      {rows.filter((r) => !r.hide).map((r) => (
        <div key={r.label} className={r.kind}><dt>{r.label}</dt><dd><Money value={r.value} /></dd></div>
      ))}
    </dl>
  );
}

function Split({ e }: { e: ExtraMonth }) {
  const sum = e.uber.target + e.shifts.target;
  if (e.target === 0 && sum === 0) return <p className="caption">Mesmo sem necessidade, vocês podem definir uma meta voluntária.</p>;
  if (sum === 0) return <p className="caption">Dividam os <Money value={e.target} /> entre o Uber do Gui e os plantões da Tati.</p>;
  return (
    <>
      <p>
        Uber <Money value={e.uber.target} className="strong" /> e plantões <Money value={e.shifts.target} className="strong" /> somam <Money value={sum} className="strong" />.
        {e.target > 0 && (e.gap === 0 ? ' As metas cobrem o total necessário.' : <> Faltam <Money value={e.gap} className="strong neg" /> para cobrir o total de <Money value={e.target} />.</>)}
      </p>
      {e.otherReceived > 0 && <p className="caption">Outras fontes de renda extra já trouxeram <Money value={e.otherReceived} />, que também diminuem o que falta.</p>}
    </>
  );
}

function Amount({ received, target, label }: { received: Cents; target: Cents; label: string }) {
  return (
    <>
      <p className="activity-amount"><strong><Money value={received} /></strong>{target > 0 && <span className="muted">de <Money value={target} /></span>}</p>
      {target > 0 && <Meter value={ratio(received, target)} label={label} tone={toneOf(received, target)} />}
    </>
  );
}

/** Dia sugerido no registro: hoje, ou o primeiro dia do mês que está aberto. */
const dayFor = (month: string, today: string) => (monthOf(today) === month ? today : dateIn(month, 1));

function Uber({ e }: { e: ExtraMonth }) {
  const { month, today, openEditor, status } = useApp();
  const u = e.uber;
  const date = dayFor(month, today);
  const past = date <= today;
  const add = () => openEditor({
    mode: 'new', kind: 'income',
    preset: { categoryId: UBER, person: 'gui', description: 'Uber', date, settled: past, settledOn: past ? date : null },
  });
  return (
    <section className="panel">
      <div className="panel-head"><h2>Uber do Gui</h2>{!status.limited && <button className="link small" onClick={add}>Registrar ganho</button>}</div>
      <Amount received={u.received} target={u.target} label="Uber do Gui" />
      <dl className="facts">
        <div><dt>Recebido, antes dos custos</dt><dd><Money value={u.gross} /></dd></div>
        <div><dt>Custos</dt><dd><Money value={u.costs} /></dd></div>
        <div><dt>Falta para a meta</dt><dd><Money value={u.missing} /></dd></div>
        <div><dt>Dias trabalhados</dt><dd className="num">{u.daysWorked}{u.daysPlanned > 0 && ` de ${u.daysPlanned}`}</dd></div>
        <div><dt>Média por dia</dt><dd>{u.average === null ? '—' : <Money value={u.average} />}</dd></div>
        <div className="total"><dt>Necessário por dia restante</dt><dd>{u.daily === null ? '—' : <Money value={u.daily} />}</dd></div>
      </dl>
      <p className="caption">{uberHint(e)}</p>
      <Items items={u.items} />
    </section>
  );
}

function uberHint({ uber: u }: ExtraMonth): string {
  if (u.target === 0) return 'Definam uma meta e quantos dias o Gui pretende trabalhar.';
  if (u.missing === 0) return u.received > u.target ? `Passou ${formatMoney(u.received - u.target)} da meta.` : 'Meta alcançada.';
  if (u.calendarLeft === 0) return 'Não há mais dias neste mês.';
  if (u.daysPlanned === 0) return 'Informem os dias planejados para calcular o valor por dia.';
  if (u.daysLeft === 0) return 'Os dias planejados acabaram e ainda falta para a meta. Incluam mais dias ou ajustem o valor.';
  const left = `${plural(u.daysLeft, 'dia planejado', 'dias planejados')} pela frente.`;
  return u.daysLeft > u.calendarLeft ? `${left} Só ${u.calendarLeft === 1 ? 'resta 1' : `restam ${u.calendarLeft}`} no mês.` : left;
}

function Shifts({ e }: { e: ExtraMonth }) {
  const { month, today, openEditor, status } = useApp();
  const s = e.shifts;
  const add = () => openEditor({
    mode: 'new', kind: 'income',
    preset: { categoryId: SHIFT, person: 'tati', description: 'Plantão', amount: s.value, date: dayFor(month, today) },
  });
  return (
    <section className="panel">
      <div className="panel-head"><h2>Plantões da Tati</h2>{!status.limited && <button className="link small" onClick={add}>Registrar plantão</button>}</div>
      <Amount received={s.received} target={s.target} label="Plantões da Tati" />
      <dl className="facts">
        <div><dt>Valor por plantão</dt><dd><Money value={s.value} /></dd></div>
        <div><dt>Planejados</dt><dd className="num">{s.planned}</dd></div>
        <div><dt>Necessários para a meta</dt><dd className="num">{s.needed}</dd></div>
        <div><dt>Realizados</dt><dd className="num">{s.done}</dd></div>
        <div><dt>Falta para a meta</dt><dd><Money value={s.missing} /></dd></div>
        <div className="total"><dt>Plantões que faltam</dt><dd className="num">{s.missingShifts}</dd></div>
      </dl>
      <p className="caption">
        {s.awaiting > 0 ? `${formatMoney(s.awaiting)} já trabalhados ainda não foram recebidos.`
          : s.target === 0 ? 'Definam uma meta em reais ou quantos plantões a Tati pretende fazer.'
            : s.received > s.target ? `Passou ${formatMoney(s.received - s.target)} da meta.`
              : 'O valor de cada plantão pode ser diferente do padrão.'}
      </p>
      <Items items={s.items} />
    </section>
  );
}

const Items = ({ items }: { items: ExtraMonth['uber']['items'] }) =>
  (items.length > 0 ? <ul className="rows">{items.map((o) => <EntryRow key={o.id} item={o} />)}</ul> : null);

function PlanForm({ onClose }: { onClose(): void }) {
  const { ledger: live, month, run } = useApp();
  const [ledger] = useState(live);
  const { plan, need } = extraIncome(ledger, month);
  const [form, setForm] = useState<MonthPlan>(plan);
  const inherited = shiftValue(ledger, month);
  const [value, setValue] = useState(inherited);
  const set = (patch: Partial<MonthPlan>) => setForm((f) => ({ ...f, ...patch }));
  const percent = form.split === 'percent';
  const total = Math.max(need, form.goal);
  const targets = targetsOf(form, total, value || inherited);
  const sum = targets.uber + targets.shifts;
  const points = (form.uber ?? 0) + (form.shifts ?? 0);
  const over = percent && points > 100;
  // Trocar de unidade mantém as metas que já estavam definidas.
  const convert = (split: MonthPlan['split']) => {
    if (split === form.split) return;
    const share = (cents: Cents) => Math.min(100, Math.round((cents / total) * 100));
    const to = (current: number | null, cents: Cents) => (current === null || (split === 'percent' && total === 0) ? null : split === 'percent' ? share(cents) : cents);
    set({ split, uber: to(form.uber, targets.uber), shifts: to(form.shifts, targets.shifts) });
  };
  const count = (label: string, key: 'uberDays' | 'shiftCount', max: number) => (
    <Field label={label}>
      <input type="number" inputMode="numeric" min={0} max={max} placeholder="0" value={form[key] || ''}
        onChange={(e) => set({ [key]: Math.max(0, Math.min(max, Math.trunc(Number(e.target.value)) || 0)) })} />
    </Field>
  );
  const goal = (label: string, key: 'uber' | 'shifts', hint: string) => (
    <Field label={`${label}${percent ? ' (%)' : ''}`} hint={percent && total > 0 ? formatMoney(targets[key]) : hint}>
      {percent
        ? <input type="number" inputMode="numeric" min={0} max={100} placeholder="0" value={form[key] ?? ''}
          onChange={(e) => set({ [key]: e.target.value === '' ? null : Math.max(0, Math.min(100, Math.trunc(Number(e.target.value)) || 0)) })} />
        : <MoneyInput value={form[key] ?? 0} onChange={(cents) => set({ [key]: cents || null })} />}
    </Field>
  );
  return (
    <Sheet title={`Metas de ${monthName(month)}`} onClose={onClose}
      onSubmit={() => {
        if (over) return;
        const doc: MonthPlan = { ...emptyPlan(month), ...form, shiftValue: value && value !== inherited ? value : form.shiftValue };
        if (run(() => [{ type: 'set', collection: 'plans', doc }], 'Metas salvas', ledger)) onClose();
      }}
      footer={<button className="btn primary grow">Salvar</button>}>
      <p>{need > 0 ? <>As despesas pedem <Money value={need} className="strong" /> de renda extra neste mês.</> : COVERED}</p>
      <Field label="Meta voluntária (opcional)" hint="Vale quando for maior que a necessidade."><MoneyInput value={form.goal} onChange={(cents) => set({ goal: cents })} /></Field>
      <section className="form-section">
        <span className="field-label">Dividir em</span>
        <Segmented<MonthPlan['split']> label="Dividir em" value={form.split} onChange={convert}
          options={[{ value: 'value', label: 'Reais' }, { value: 'percent', label: 'Porcentagem' }]} />
        <div className="form-grid">
          {goal('Meta do Uber', 'uber', 'Valor líquido, já sem os custos.')}
          {goal('Meta de plantões', 'shifts', 'Vazia, usa os plantões planejados.')}
        </div>
        {over ? <p className="field-error" role="alert">As porcentagens passam de 100%.</p>
          : total > 0 && sum > 0 && <p className="field-hint">{sum >= total ? 'As metas cobrem o total.' : `Faltam ${formatMoney(total - sum)} para cobrir ${formatMoney(total)}.`}</p>}
      </section>
      <section className="form-section">
        <div className="form-grid">
          {count('Dias de Uber planejados', 'uberDays', 31)}
          {count('Plantões planejados', 'shiftCount', 100)}
          <Field label="Valor por plantão" hint="Vale deste mês em diante. Os já registrados não mudam."><MoneyInput value={value} onChange={setValue} /></Field>
        </div>
      </section>
    </Sheet>
  );
}
