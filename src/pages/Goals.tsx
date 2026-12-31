import { Landmark, PiggyBank, Plane, ShoppingBag, Target, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../app/state';
import { contribute, deleteContribution } from '../domain/commands';
import { fullDate, isMonth, monthLabel, monthOf, monthsBetween } from '../domain/dates';
import { GOAL_LABEL } from '../domain/labels';
import { formatMoney, formatPercent } from '../domain/money';
import type { Goal, GoalType } from '../domain/types';
import { ArchiveButton, ArchiveNote } from '../ui/Archive';
import { cx, Empty, Field, Meter, Money, MoneyInput, PageHeader, PersonBadge, Segmented, Sheet, Switch } from '../ui/kit';

const ICON = { reserve: PiggyBank, travel: Plane, purchase: ShoppingBag, investment: TrendingUp, other: Target };

export function Goals() {
  const { ledger } = useApp();
  const [editing, setEditing] = useState<Goal | 'new' | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const goals = [...ledger.db.goals].sort((a, b) => Number(a.archived) - Number(b.archived) || a.createdAt.localeCompare(b.createdAt));
  const opened = goals.find((g) => g.id === openId);
  const saved = goals.reduce((t, g) => t + ledger.goalBalance(g), 0);
  return (
    <>
      <PageHeader title="Metas"><button className="btn primary" onClick={() => setEditing('new')}>Nova meta</button></PageHeader>
      {goals.length === 0 ? (
        <section className="panel">
          <Empty title="Qual é o próximo objetivo?" action={<button className="btn primary" onClick={() => setEditing('new')}>Nova meta</button>}>
            Reserva de emergência, viagem, um bem ou investimentos. A sobra de cada mês pode ir direto para cá.
          </Empty>
        </section>
      ) : (
        <>
          <section className="hero"><div className="verdict"><p>Guardado em metas</p><strong className="num">{formatMoney(saved)}</strong></div></section>
          <ul className="goals">
            {goals.map((g) => <GoalItem key={g.id} goal={g} onOpen={() => setOpenId(g.id)} />)}
          </ul>
        </>
      )}
      {opened && !editing && <GoalSheet goal={opened} onClose={() => setOpenId(null)} onEdit={() => setEditing(opened)} />}
      {editing && <GoalForm goal={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function pace(goal: Goal, balance: number, now: string) {
  const left = goal.target - balance;
  if (left <= 0) return <>Meta alcançada</>;
  if (!goal.deadline) return <>Faltam <Money value={left} /></>;
  const months = monthsBetween(now, goal.deadline) + 1;
  if (months <= 0) return <>O prazo passou e faltam <Money value={left} /></>;
  return <><Money value={Math.ceil(left / months)} /> por mês até {monthLabel(goal.deadline).toLowerCase()}</>;
}

function GoalItem({ goal, onOpen }: { goal: Goal; onOpen(): void }) {
  const { ledger, today } = useApp();
  const balance = ledger.goalBalance(goal);
  const Icon = ICON[goal.type] ?? Landmark;
  const done = balance >= goal.target;
  return (
    <li className={cx('panel goal', goal.archived && 'settled')}>
      <button onClick={onOpen}>
        <span className="goal-title"><span className="cat-icon"><Icon size={18} aria-hidden /></span>
          <span className="row-text"><strong>{goal.name}</strong><span><em>{goal.archived ? 'Arquivada' : GOAL_LABEL[goal.type]}</em></span></span>
          <span className="goal-percent num">{formatPercent(balance / goal.target)}</span></span>
        <Meter value={balance / goal.target} label={goal.name} tone={done ? 'good' : 'accent'} />
        <span className="goal-foot"><span><Money value={balance} className="strong" /> de <Money value={goal.target} /></span><span className="muted">{pace(goal, balance, monthOf(today))}</span></span>
      </button>
    </li>
  );
}

function GoalSheet({ goal, onClose, onEdit }: { goal: Goal; onClose(): void; onEdit(): void }) {
  const { ledger, today, month, me, run } = useApp();
  const [mode, setMode] = useState<'in' | 'out'>(goal.archived ? 'out' : 'in');
  const [amount, setAmount] = useState(0);
  const available = ledger.summary(month).available;
  const [fromMonth, setFromMonth] = useState(available > 0);
  const balance = ledger.goalBalance(goal);
  const history = ledger.db.contributions.filter((c) => c.goalId === goal.id).sort((a, b) => b.date.localeCompare(a.date));
  return (
    <Sheet title={goal.name} onClose={onClose}
      onSubmit={() => {
        const ok = run(() => contribute(goal, {
          amount: mode === 'in' ? amount : -amount, date: today, month: mode === 'in' && fromMonth ? month : null, person: me,
        }, ledger), mode === 'in' ? 'Valor guardado' : 'Retirada registrada');
        if (ok) setAmount(0);
      }}
      footer={<><button type="button" className="btn text" onClick={onEdit}>Editar meta</button><button className="btn primary grow">{mode === 'in' ? 'Guardar' : 'Retirar'}</button></>}>
      <div className="goal-summary">
        <strong className="num"><Money value={balance} /></strong><span className="muted">de <Money value={goal.target} /></span>
        <Meter value={balance / goal.target} label={goal.name} tone={balance >= goal.target ? 'good' : 'accent'} />
      </div>
      {!goal.archived && <Segmented<'in' | 'out'> label="Movimento" value={mode} onChange={setMode} options={[{ value: 'in', label: 'Guardar' }, { value: 'out', label: 'Retirar' }]} />}
      {goal.archived && <p className="note">Meta arquivada. Dá para retirar o que está guardado; para guardar mais, desarquive em “Editar meta”.</p>}
      <Field label="Valor"><MoneyInput value={amount} onChange={setAmount} /></Field>
      {mode === 'in' && (
        <>
          <Switch label={`Usar a sobra de ${monthLabel(month).toLowerCase()}`} checked={fromMonth} onChange={setFromMonth} />
          <p className="field-hint">{fromMonth ? <>Há <Money value={Math.max(0, available)} /> livres neste mês.</> : 'Dinheiro que não veio do orçamento do mês, como um valor já guardado.'}</p>
        </>
      )}
      {(history.length > 0 || goal.initial > 0) && (
        <div className="group">
          <div className="panel-head sub"><h2>Histórico</h2></div>
          <ul className="mini-list">
            {history.map((c) => (
              <li key={c.id}>
                <span>{fullDate(c.date)} <PersonBadge id={c.person} /></span>
                <button type="button" className="link small" onClick={() => run(() => deleteContribution(c, goal, ledger), 'Movimento apagado')}>Apagar</button>
                <Money value={c.amount} />
              </li>
            ))}
            {goal.initial > 0 && <li><span>Valor inicial</span><Money value={goal.initial} /></li>}
          </ul>
        </div>
      )}
    </Sheet>
  );
}

function GoalForm({ goal, onClose }: { goal: Goal | null; onClose(): void }) {
  const { ledger: live, today, run } = useApp();
  const [ledger] = useState(live);
  const [form, setForm] = useState<Goal>(goal ?? {
    id: crypto.randomUUID(), name: '', type: 'reserve', target: 0, initial: 0, deadline: null, archived: false, createdAt: new Date().toISOString(),
  });
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<Goal>) => setForm({ ...form, ...patch });
  const moved = goal ? ledger.goalBalance(goal) - goal.initial : 0;
  const errors = {
    name: form.name.trim() ? undefined : 'Dê um nome à meta.',
    target: form.target > 0 ? undefined : 'Informe quanto querem juntar.',
    initial: form.initial + moved >= 0 ? undefined : 'Há retiradas maiores que esse valor.',
    deadline: form.deadline === null || isMonth(form.deadline) ? undefined : 'Informe um mês válido.',
  };
  const shown: Partial<typeof errors> = tried ? errors : {};
  return (
    <Sheet title={goal ? 'Editar meta' : 'Nova meta'} onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (Object.values(errors).some(Boolean)) return;
        if (run(() => [{ type: 'set', collection: 'goals', doc: { ...form, name: form.name.trim() } }], 'Meta salva', ledger)) onClose();
      }}
      footer={<>
        {goal && <ArchiveButton collection="goals" doc={goal} seen={ledger} label="Meta" onDone={onClose} />}
        <button className="btn primary grow">Salvar</button>
      </>}>
      <div className="form-grid">
        <Field label="Nome da meta" error={shown.name} wide><input value={form.name} maxLength={60} placeholder="Ex.: Viagem de férias" onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Tipo"><select value={form.type} onChange={(e) => set({ type: e.target.value as GoalType })}>
          {Object.entries(GOAL_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Prazo (opcional)" error={shown.deadline}><input type="month" min={monthOf(today)} value={form.deadline ?? ''} onChange={(e) => set({ deadline: e.target.value || null })} /></Field>
        <Field label="Valor desejado" error={shown.target}><MoneyInput value={form.target} onChange={(target) => set({ target })} /></Field>
        <Field label="Já guardado" error={shown.initial}><MoneyInput value={form.initial} onChange={(initial) => set({ initial })} /></Field>
      </div>
      {goal && <ArchiveNote collection="goals" doc={goal} seen={ledger} />}
    </Sheet>
  );
}
