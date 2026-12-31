import { Banknote, Landmark, PiggyBank, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../app/state';
import { openInvoiceMonth } from '../domain/cards';
import { changeCycle } from '../domain/commands';
import { addMonths, dayLabel, fullDate, isMonth, monthLabel, monthName, monthOf, monthRange, monthTiny } from '../domain/dates';
import { ACCOUNT_LABEL } from '../domain/labels';
import type { Invoice, InvoiceStatus } from '../domain/ledger';
import { formatPercent } from '../domain/money';
import { PEOPLE, type Account, type AccountType, type Card, type PersonId } from '../domain/types';
import { CARD_COLORS, cardCss } from '../ui/cardColors';
import { EntryRow } from '../ui/EntryRow';
import { cx, Empty, Field, Meter, Money, MoneyInput, PageHeader, PersonBadge, Segmented, Sheet, Switch } from '../ui/kit';
import { PayInvoice } from '../ui/PayInvoice';

const STATUS: Record<InvoiceStatus, { label: string; tone: string }> = {
  empty: { label: 'Sem compras', tone: '' },
  future: { label: 'Futura', tone: '' },
  open: { label: 'Aberta', tone: 'info' },
  closed: { label: 'Fechada', tone: 'warn' },
  overdue: { label: 'Atrasada', tone: 'bad' },
  paid: { label: 'Paga', tone: 'good' },
};
const personOptions = PEOPLE.map((p) => ({ value: p.id, label: p.name }));

export function Cards({ view, param }: { view: string; param: string }) {
  const { ledger } = useApp();
  const accounts = view === 'contas';
  const [editing, setEditing] = useState<Card | 'new' | null>(null);
  const [editingAccount, setEditingAccount] = useState<Account | 'new' | null>(null);
  const cards = [...ledger.db.cards].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
  const card = cards.find((c) => c.id === view) ?? cards[0];
  return (
    <>
      <PageHeader title="Cartões e contas">
        {accounts
          ? <button className="btn primary" onClick={() => setEditingAccount('new')}>Nova conta</button>
          : <button className="btn primary" onClick={() => setEditing('new')}>Novo cartão</button>}
      </PageHeader>
      <nav className="tabs" aria-label="Cartões e contas">
        <a href="#/cartoes" aria-current={!accounts ? 'page' : undefined}>Cartões</a>
        <a href="#/cartoes/contas" aria-current={accounts ? 'page' : undefined}>Contas</a>
      </nav>
      {accounts ? <Accounts onEdit={setEditingAccount} /> : !card ? (
        <section className="panel">
          <Empty title="Nenhum cartão cadastrado" action={<button className="btn primary" onClick={() => setEditing('new')}>Novo cartão</button>}>
            Com fechamento e vencimento, cada compra vai para a fatura certa.
          </Empty>
        </section>
      ) : (
        <>
          <ul className="card-strip">
            {cards.map((c) => {
              const usage = ledger.cardUsage(c);
              return (
                <li key={c.id}>
                  <a className={cx('credit-card', !c.active && 'inactive')} style={{ background: cardCss(c.color) }}
                    href={`#/cartoes/${c.id}`} aria-current={c.id === card.id ? 'true' : undefined}>
                    <span className="cc-top"><strong>{c.name}</strong><span>{c.person === 'gui' ? 'Gui' : 'Tati'}</span></span>
                    <span className="cc-bottom">
                      <span><small>{c.active ? 'Disponível' : 'Inativo'}</small><Money value={usage.available} /></span>
                      <span>{c.institution}</span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
          <CardDetail key={`${card.id}-${param}`} card={card} initial={param} onEdit={() => setEditing(card)} />
        </>
      )}
      {editing && <CardForm card={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {editingAccount && <AccountForm account={editingAccount === 'new' ? null : editingAccount} onClose={() => setEditingAccount(null)} />}
    </>
  );
}

function CardDetail({ card, initial, onEdit }: { card: Card; initial: string; onEdit(): void }) {
  const { ledger, today, openEditor } = useApp();
  const open = openInvoiceMonth(today, card);
  const [month, setMonth] = useState(isMonth(initial) ? initial : open);
  const [paying, setPaying] = useState(false);
  const usage = ledger.cardUsage(card);
  const invoice = ledger.invoice(card.id, month)!;
  const ratio = usage.used / card.limit;
  const strip = monthRange(addMonths(month, -2), 6);
  return (
    <div className="columns wide-left">
      <section className="panel">
        <div className="invoice-strip" role="group" aria-label="Faturas">
          <button className="icon-btn" aria-label="Faturas anteriores" onClick={() => setMonth(addMonths(month, -1))}>‹</button>
          {strip.map((m) => {
            const i = ledger.invoice(card.id, m)!;
            return (
              <button key={m} aria-pressed={m === month} className={cx(m === month && 'on')} onClick={() => setMonth(m)}>
                <span>{monthTiny(m)}{m === open && <i className="dot" title="Recebendo compras" />}</span>
                <Money value={i.total} />
              </button>
            );
          })}
          <button className="icon-btn" aria-label="Próximas faturas" onClick={() => setMonth(addMonths(month, 1))}>›</button>
        </div>
        <InvoiceHead invoice={invoice} onPay={() => setPaying(true)} />
        {invoice.items.length ? (
          <ul className="rows">{invoice.items.map((o) => <EntryRow key={o.id} item={o} />)}</ul>
        ) : <Empty title={`Nenhuma compra na fatura de ${monthName(month)}`} />}
        <Payments invoice={invoice} />
      </section>
      <div className="stack">
        <section className="panel">
          <div className="panel-head"><h2>Limite</h2><button className="link small" onClick={onEdit}>Editar cartão</button></div>
          <Meter value={ratio} label="Limite utilizado" tone={ratio > 0.9 ? 'bad' : ratio > 0.7 ? 'warn' : 'accent'} />
          <dl className="facts">
            <div><dt>Utilizado ({formatPercent(ratio)})</dt><dd><Money value={usage.used} /></dd></div>
            <div><dt>Disponível</dt><dd><Money value={usage.available} className={cx(usage.available < 0 && 'neg')} /></dd></div>
            <div><dt>Limite total</dt><dd><Money value={card.limit} /></dd></div>
            <div><dt>Em parcelas futuras</dt><dd><Money value={usage.futureInstallments} /></dd></div>
          </dl>
          <p className="caption">Fecha no dia {card.closingDay} e vence no dia {card.dueDay}. Compras no dia do fechamento vão para a fatura seguinte.</p>
        </section>
        {card.active && (
          <button className="btn block" onClick={() => openEditor({ mode: 'new', kind: 'expense', cardId: card.id })}>Nova compra neste cartão</button>
        )}
      </div>
      {paying && <PayInvoice invoice={invoice} onClose={() => setPaying(false)} />}
    </div>
  );
}

function InvoiceHead({ invoice, onPay }: { invoice: Invoice; onPay(): void }) {
  const status = STATUS[invoice.status];
  return (
    <div className="invoice-head">
      <div>
        <p>Fatura de {monthLabel(invoice.month).toLowerCase()} <span className={cx('pill', status.tone)}>{status.label}</span></p>
        <strong className="num"><Money value={invoice.total} /></strong>
        <span className="muted">
          Fecha em {dayLabel(invoice.closing)}, vence em {dayLabel(invoice.due)}
          {invoice.paid > 0 && invoice.pending > 0 && <>. Pago <Money value={invoice.paid} />, falta <Money value={invoice.pending} /></>}
        </span>
        {invoice.credit > 0 && <span className="note">Foi pago <Money value={invoice.credit} /> além do total atual. Confira se alguma compra foi apagada ou se um pagamento foi registrado duas vezes.</span>}
      </div>
      {invoice.pending > 0 && <button className="btn primary" onClick={onPay}>Pagar fatura</button>}
    </div>
  );
}

function Payments({ invoice }: { invoice: Invoice }) {
  const { ledger, run } = useApp();
  if (!invoice.payments.length) return null;
  return (
    <div className="group">
      <div className="panel-head sub"><h2>Pagamentos desta fatura</h2></div>
      <ul className="mini-list">
        {invoice.payments.map((p) => (
          <li key={p.id}>
            <span>{fullDate(p.date)}{p.accountId && `, ${ledger.account(p.accountId)?.name ?? ''}`}</span>
            <button className="link small" onClick={() => run(() => [{ type: 'delete', collection: 'payments', id: p.id }], 'Pagamento desfeito')}>Desfazer</button>
            <Money value={p.amount} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Tudo menos os dias, que mudam só por `changeCycle`. */
const rest = ({ closingDay: _c, dueDay: _d, past: _p, ...card }: Card) => card;

function CardForm({ card, onClose }: { card: Card | null; onClose(): void }) {
  const { ledger: live, me, today, run } = useApp();
  const [ledger] = useState(live);
  const [form, setForm] = useState<Card>(card ?? {
    id: crypto.randomUUID(), name: '', institution: '', limit: 0, closingDay: 0, dueDay: 0, person: me, active: true, color: 'graphite',
  });
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<Card>) => setForm({ ...form, ...patch });
  const dayError = (d: number) => (Number.isInteger(d) && d >= 1 && d <= 31 ? undefined : 'Use um dia de 1 a 31.');
  const errors = {
    name: form.name.trim() ? undefined : 'Dê um nome ao cartão.',
    limit: form.limit > 0 ? undefined : 'Informe o limite.',
    closingDay: dayError(form.closingDay),
    dueDay: dayError(form.dueDay) ?? (form.dueDay === form.closingDay ? 'Precisa ser diferente do fechamento.' : undefined),
  };
  const shown = tried ? errors : { name: undefined, limit: undefined, closingDay: undefined, dueDay: undefined };
  const uses = card ? ledger.references('cardId', card.id) : 0;
  const cycleChanged = card && uses > 0 && (card.closingDay !== form.closingDay || card.dueDay !== form.dueDay);
  return (
    <Sheet title={card ? 'Editar cartão' : 'Novo cartão'} onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (Object.values(errors).some(Boolean)) return;
        const next = { ...form, name: form.name.trim(), institution: form.institution.trim() };
        const doc = cycleChanged
          ? { ...changeCycle(card, form.closingDay, form.dueDay, today), ...rest(next) } : next;
        if (run(() => [{ type: 'set', collection: 'cards', doc }], 'Cartão salvo', ledger)) onClose();
      }}
      footer={<>
        {card && uses === 0 && <button type="button" className="btn text danger" onClick={() => {
          if (run(() => [{ type: 'delete', collection: 'cards', id: card.id }], 'Cartão apagado', ledger)) onClose();
        }}>Apagar</button>}
        <button className="btn primary grow">Salvar</button>
      </>}>
      <div className="form-grid">
        <Field label="Nome do cartão" error={shown.name} wide><input value={form.name} maxLength={40} placeholder="Ex.: Nubank Gui" onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Instituição"><input value={form.institution} maxLength={40} onChange={(e) => set({ institution: e.target.value })} /></Field>
        <Field label="Limite total" error={shown.limit}><MoneyInput value={form.limit} onChange={(limit) => set({ limit })} /></Field>
        <Field label="Dia do fechamento" error={shown.closingDay}><input type="number" inputMode="numeric" min={1} max={31} value={form.closingDay || ''} onChange={(e) => set({ closingDay: Number(e.target.value) })} /></Field>
        <Field label="Dia do vencimento" error={shown.dueDay}><input type="number" inputMode="numeric" min={1} max={31} value={form.dueDay || ''} onChange={(e) => set({ dueDay: Number(e.target.value) })} /></Field>
        <div className="field wide"><span className="field-label">Responsável</span><Segmented<PersonId> label="Responsável" value={form.person} options={personOptions} onChange={(person) => set({ person })} /></div>
        <div className="field wide">
          <span className="field-label">Cor</span>
          <div className="swatches" role="radiogroup" aria-label="Cor">
            {Object.entries(CARD_COLORS).map(([id, c]) => (
              <button type="button" key={id} role="radio" aria-checked={form.color === id} aria-label={c.name} title={c.name}
                style={{ background: c.css }} onClick={() => set({ color: id })} />
            ))}
          </div>
        </div>
      </div>
      {cycleChanged && <p className="note">As faturas até {monthLabel(openInvoiceMonth(today, card)).toLowerCase()} continuam com as datas atuais. As novas valem a partir da seguinte, e o que já foi lançado não muda de fatura.</p>}
      {card && <section className="form-section"><Switch label="Cartão ativo" checked={form.active} onChange={(active) => set({ active })} />
        {uses > 0 && <p className="field-hint">Este cartão tem lançamentos, por isso pode ser desativado, mas não apagado.</p>}</section>}
    </Sheet>
  );
}

const ACCOUNT_ICON = { checking: Landmark, savings: PiggyBank, cash: Banknote, wallet: Smartphone };

function Accounts({ onEdit }: { onEdit(account: Account | 'new'): void }) {
  const { ledger, today } = useApp();
  const month = monthOf(today);
  const accounts = [...ledger.db.accounts].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
  if (!accounts.length) {
    return (
      <section className="panel">
        <Empty title="Nenhuma conta cadastrada" action={<button className="btn primary" onClick={() => onEdit('new')}>Nova conta</button>}>
          Cadastrem contas bancárias, dinheiro ou carteiras digitais para saber de onde sai cada pagamento por Pix, débito ou boleto.
        </Empty>
      </section>
    );
  }
  return (
    <section className="panel">
      <div className="panel-head"><h2>Movimento de {monthName(month)}</h2></div>
      <ul className="rows">
        {accounts.map((a) => {
          const flow = ledger.accountFlow(a.id, month);
          const Icon = ACCOUNT_ICON[a.type];
          return (
            <li key={a.id} className={cx('row', !a.active && 'settled')}>
              <button className="row-main" onClick={() => onEdit(a)}>
                <span className="cat-icon"><Icon size={18} strokeWidth={1.8} aria-hidden /></span>
                <span className="row-text"><strong>{a.name}</strong><span><em>{a.active ? ACCOUNT_LABEL[a.type] : 'Inativa'}</em><PersonBadge id={a.person} /></span></span>
                <span className="plan-side"><small>entrou <Money value={flow.received} /></small><small>saiu <Money value={flow.paid} /></small></span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="caption">Soma o que foi marcado como pago ou recebido em cada conta. Não é o saldo do banco.</p>
    </section>
  );
}

function AccountForm({ account, onClose }: { account: Account | null; onClose(): void }) {
  const { ledger: live, me, run } = useApp();
  const [ledger] = useState(live);
  const [form, setForm] = useState<Account>(account ?? { id: crypto.randomUUID(), name: '', institution: '', type: 'checking', person: me, active: true });
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<Account>) => setForm({ ...form, ...patch });
  const uses = account ? ledger.references('accountId', account.id) : 0;
  return (
    <Sheet title={account ? 'Editar conta' : 'Nova conta'} onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!form.name.trim()) return;
        if (run(() => [{ type: 'set', collection: 'accounts', doc: { ...form, name: form.name.trim() } }], 'Conta salva', ledger)) onClose();
      }}
      footer={<>
        {account && uses === 0 && <button type="button" className="btn text danger" onClick={() => {
          if (run(() => [{ type: 'delete', collection: 'accounts', id: account.id }], 'Conta apagada', ledger)) onClose();
        }}>Apagar</button>}
        <button className="btn primary grow">Salvar</button>
      </>}>
      <div className="form-grid">
        <Field label="Nome da conta" error={tried && !form.name.trim() ? 'Dê um nome à conta.' : undefined} wide><input value={form.name} maxLength={40} placeholder="Ex.: Itaú Tati" onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Tipo"><select value={form.type} onChange={(e) => set({ type: e.target.value as AccountType })}>
          {Object.entries(ACCOUNT_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Instituição"><input value={form.institution} maxLength={40} onChange={(e) => set({ institution: e.target.value })} /></Field>
        <div className="field wide"><span className="field-label">Responsável</span><Segmented<PersonId> label="Responsável" value={form.person} options={personOptions} onChange={(person) => set({ person })} /></div>
      </div>
      {account && <section className="form-section"><Switch label="Conta ativa" checked={form.active} onChange={(active) => set({ active })} />
        {uses > 0 && <p className="field-hint">Esta conta tem lançamentos, por isso pode ser desativada, mas não apagada.</p>}</section>}
    </Sheet>
  );
}
