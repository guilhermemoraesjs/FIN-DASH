import { useState } from 'react';
import { useApp } from '../app/state';
import { dayLabel, isMonth, monthLabel, monthName, type Month } from '../domain/dates';
import { PURCHASE_LABEL } from '../domain/labels';
import {
  asksExpense, expenseExists, markBought, PURCHASE_CATEGORIES, shoppingList, type PurchaseGroup,
} from '../domain/shopping';
import { sumBy } from '../domain/money';
import { PEOPLE, type PersonId, type Purchase, type PurchaseCategory } from '../domain/types';
import { CategoryIcon } from '../ui/icons';
import { CheckButton, cx, Empty, Field, Meter, Money, MoneyInput, MonthNav, PageHeader, PersonBadge, Sheet } from '../ui/kit';

const ICON: Record<PurchaseCategory, string> = {
  home: 'home', food: 'utensils', clothing: 'shirt', personal: 'heart', electronics: 'plug', gifts: 'gift', other: 'dots',
};
const items = (n: number) => `${n} ${n === 1 ? 'item' : 'itens'}`;

/** Lista do casal. Adicionar ou marcar um item nunca cria despesa: isso só acontece pelo formulário de Saídas. */
export function Shopping({ adding, onAdding }: { adding: boolean; onAdding(open: boolean): void }) {
  const { ledger, month, setMonth, today, run, openEditor, status } = useApp();
  const [editing, setEditing] = useState<Purchase | null>(null);
  const [askingId, setAsking] = useState<string | null>(null);
  // Sempre o item como está agora; se o outro já o resolveu, a pergunta some.
  const asking = ledger.db.purchases.find((p) => p.id === askingId && asksExpense(ledger.db, p));
  const list = shoppingList(ledger.db, month);
  const total = list.pendingCount + list.boughtCount;
  const name = monthName(month);

  const buy = (item: Purchase) => run(() => markBought(item, true, today), 'Item comprado');
  const toggle = (item: Purchase) => {
    if (item.bought) {
      run(() => markBought(item, false, today),
        expenseExists(ledger.db, item) ? 'Voltou para pendente. A despesa continua em Saídas' : 'Voltou para pendente');
    } else if (asksExpense(ledger.db, item)) setAsking(item.id);
    else buy(item);
  };
  const register = (item: Purchase) => {
    setAsking(null);
    openEditor({
      mode: 'new', kind: 'expense', purchase: item,
      preset: { description: item.name, amount: item.amount!, date: today, ...(item.person ? { person: item.person } : {}) },
    });
  };

  const row = (item: Purchase) => (
    <li key={item.id} className={cx('row', item.bought && 'settled')}>
      <CheckButton checked={item.bought} onClick={() => toggle(item)}
        label={item.bought ? `Desmarcar ${item.name} como comprado` : `Marcar ${item.name} como comprado`} />
      <button className="row-main" onClick={() => setEditing(item)}>
        <CategoryIcon name={ICON[item.category]} />
        <span className="row-text">
          <strong>{item.name}</strong>
          <span>
            {item.bought && <em>{dayLabel(item.boughtOn!)}</em>}
            {item.person && <PersonBadge id={item.person} />}
            {expenseExists(ledger.db, item) && <em>Despesa registrada</em>}
          </span>
          {item.notes && <span className="row-notes">{item.notes}</span>}
        </span>
        {item.amount !== null && <Money value={item.amount} className="row-amount" />}
      </button>
    </li>
  );
  const section = (title: string, count: number, groups: PurchaseGroup[], empty: string) => (
    <section className="panel list">
      <div className="panel-head"><h2>{title}</h2><span className="group-total">{items(count)}</span></div>
      {groups.length === 0 && <p className="caption shopping-empty">{empty}</p>}
      {groups.map((g) => (
        <div key={g.category} className="group shopping">
          <div className="panel-head">
            <h3>{PURCHASE_LABEL[g.category]}</h3>
            <span className="group-total">{items(g.items.length)}{g.items.some((i) => i.amount !== null) && <> • <Money value={sumBy(g.items, (i) => i.amount ?? 0)} /></>}</span>
          </div>
          <ul className="rows">{g.items.map(row)}</ul>
        </div>
      ))}
    </section>
  );

  return (
    <>
      <PageHeader title="Compras" scope="all">
        <MonthNav month={month} today={today} onChange={setMonth} />
        {!status.shoppingClosed && <button className="btn primary desktop-only" onClick={() => onAdding(true)}>Adicionar item</button>}
      </PageHeader>
      {status.shoppingClosed ? (
        <section className="panel">
          <Empty title="A lista de compras ainda não foi liberada">
            Falta atualizar as regras do Firebase. O resto do app funciona normalmente.
          </Empty>
        </section>
      ) : total === 0 ? (
        <section className="panel">
          <Empty title={`Nenhuma compra planejada em ${name}`} action={<button className="btn primary" onClick={() => onAdding(true)}>Adicionar item</button>}>
            Anotem o que pretendem comprar no mês. Um item só vira despesa se vocês quiserem.
          </Empty>
        </section>
      ) : (
        <>
          <section className="hero summary">
            <p>Falta comprar em {name}</p>
            <strong className="num">{items(list.pendingCount)}</strong>
            <dl>
              <div><dt>Comprados</dt><dd className="num">{items(list.boughtCount)}</dd></div>
              <div><dt>Estimativa do que falta</dt><dd><Money value={list.estimate} /></dd></div>
            </dl>
            <Meter value={list.boughtCount / total} label="Itens comprados" />
            <p className="summary-foot">
              <span><i className={cx(list.boughtCount > 0 && 'on')} aria-hidden />{list.boughtCount} de {items(total)} {total === 1 ? 'comprado' : 'comprados'}</span>
              {list.unpriced > 0 && <span className="pill">{list.unpriced} sem valor</span>}
            </p>
          </section>
          <div className="columns">
            {section('Pendentes', list.pendingCount, list.pending, 'Tudo comprado neste mês.')}
            {section('Comprados', list.boughtCount, list.bought, 'Nada comprado ainda.')}
          </div>
        </>
      )}
      {adding && !status.shoppingClosed && <PurchaseForm key="new" item={null} month={month} onClose={() => onAdding(false)} />}
      {editing && <PurchaseForm key={editing.id} item={editing} month={month} onClose={() => setEditing(null)} />}
      {asking && (
        <Sheet title="Você deseja registrar esta compra como uma despesa?" onClose={() => setAsking(null)}>
          <p className="shopping-asked"><strong>{asking.name}</strong><Money value={asking.amount!} /></p>
          <div className="choices">
            <button onClick={() => register(asking)}>
              <strong>Sim, registrar como despesa</strong><span>Abre o formulário de Saídas. Nada é gravado antes de você concluir.</span>
            </button>
            <button onClick={() => { setAsking(null); buy(asking); }}>
              <strong>Não, apenas marcar como comprado</strong><span>Muda só a lista, sem alteração financeira.</span>
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}

function PurchaseForm({ item, month, onClose }: { item: Purchase | null; month: Month; onClose(): void }) {
  const { ledger: live, run } = useApp();
  const [ledger] = useState(live);
  const [form, setForm] = useState<Purchase>(item ?? {
    id: crypto.randomUUID(), name: '', category: 'home', month, person: null, amount: null, notes: '',
    bought: false, boughtOn: null, expenseId: null, createdAt: new Date().toISOString(),
  });
  const [tried, setTried] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const set = (patch: Partial<Purchase>) => setForm({ ...form, ...patch });
  const errors = {
    name: form.name.trim() ? undefined : 'Diga o que vão comprar.',
    month: isMonth(form.month) ? undefined : 'Informe um mês válido.',
  };
  const shown: Partial<typeof errors> = tried ? errors : {};
  const registered = item !== null && expenseExists(ledger.db, item);

  if (item && deleting) {
    return (
      <Sheet title={`Apagar “${item.name}”?`} onClose={() => setDeleting(false)}>
        <div className="choices">
          <button className="danger" onClick={() => {
            if (run(() => [{ type: 'delete', collection: 'purchases', id: item.id }], 'Item apagado', ledger)) onClose();
          }}>
            <strong>Apagar</strong>
            <span>{registered ? 'Sai da lista. A despesa registrada continua em Saídas.' : 'Você ainda poderá desfazer logo em seguida.'}</span>
          </button>
          <button onClick={() => setDeleting(false)}><strong>Manter</strong></button>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet title={item ? 'Editar item' : 'Novo item'} onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (Object.values(errors).some(Boolean)) return;
        const doc = { ...form, name: form.name.trim(), notes: form.notes.trim() };
        const message = !item ? 'Item adicionado' : doc.month === item.month ? 'Item salvo' : `Item movido para ${monthLabel(doc.month).toLowerCase()}`;
        if (run(() => [{ type: 'set', collection: 'purchases', doc }], message, ledger)) onClose();
      }}
      footer={<>
        {item && <button type="button" className="btn text danger" onClick={() => setDeleting(true)}>Apagar</button>}
        <button className="btn primary grow">{item ? 'Salvar' : 'Adicionar'}</button>
      </>}>
      <div className="form-grid">
        <Field label="Nome do produto" error={shown.name} wide>
          <input value={form.name} maxLength={100} autoFocus={!item} placeholder="Ex.: Jogo de toalhas" onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="Categoria"><select value={form.category} onChange={(e) => set({ category: e.target.value as PurchaseCategory })}>
          {PURCHASE_CATEGORIES.map((c) => <option key={c} value={c}>{PURCHASE_LABEL[c]}</option>)}</select></Field>
        <Field label="Mês" error={shown.month}><input type="month" value={form.month} onChange={(e) => set({ month: e.target.value })} /></Field>
        <Field label="Responsável (opcional)"><select value={form.person ?? ''} onChange={(e) => set({ person: (e.target.value || null) as PersonId | null })}>
          <option value="">Sem responsável</option>
          {PEOPLE.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Valor estimado (opcional)"><MoneyInput value={form.amount ?? 0} onChange={(amount) => set({ amount: amount || null })} /></Field>
        <Field label="Observações (opcional)" wide>
          <textarea rows={2} maxLength={500} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
      </div>
      {registered && <p className="note">A despesa desta compra já está em Saídas. Mudar o item aqui não altera a despesa.</p>}
    </Sheet>
  );
}
