import { useState } from 'react';
import { useApp, type EditorRequest } from '../app/state';
import { createEntry, deleteEntry, draftFrom, updateEntry, validateDraft, type EntryDraft, type Errors } from '../domain/commands';
import { dayLabel, isDate, monthName, monthOf } from '../domain/dates';
import { lastFill, withFuelCategory } from '../domain/fuel';
import { formatMoney } from '../domain/money';
import { FUEL, UBER } from '../domain/seed';
import { FuelCostField, invoiceFor, LitersField, PaymentFields, withInvoice } from './entryFields';
import { Field, MoneyInput, Sheet } from './kit';

/** Formulário curto de um dia de Uber (entrada) ou de um abastecimento (despesa). O registro é um lançamento comum. */
export function QuickEditor({ request }: { request: EditorRequest }) {
  const { ledger: live, today, run, closeEditor } = useApp();
  const [ledger] = useState(live);
  const editing = request.mode === 'edit' ? request.item : null;
  const uber = (editing?.kind ?? (request.mode === 'new' ? request.kind : 'income')) === 'income';
  const [draft, setDraft] = useState<EntryDraft>(() => {
    if (editing) return draftFrom(editing);
    const last = uber ? undefined : lastFill(ledger);
    const card = last?.cardId && ledger.card(last.cardId)?.active ? last.cardId : null;
    const account = last?.accountId && ledger.account(last.accountId)?.active ? last.accountId : null;
    return {
      kind: uber ? 'income' : 'expense', description: uber ? 'Uber' : 'Gasolina', amount: 0, person: 'gui',
      categoryId: uber ? UBER : FUEL, notes: '', tag: '',
      nature: uber ? null : 'variable', ...(uber ? {} : { need: 'essential' as const }),
      // Repete a forma de pagamento do último abastecimento.
      method: uber ? null : last?.method === 'credit' ? card ? 'credit' : 'pix' : last?.method ?? 'pix',
      accountId: account, cardId: card, date: today, invoiceMonth: null, settled: true, settledOn: today,
      repeat: 'none', intervalMonths: 1, endMonth: null, installments: 2, firstInstallment: 1, amountMode: 'total',
      ...(request.mode === 'new' ? request.preset : {}),
    };
  });
  const [submitted, setSubmitted] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const set = (patch: Partial<EntryDraft>) => setDraft((d) => withInvoice(d, patch));

  const resolve = () => {
    const next = uber || editing ? { ops: [], ledger } : withFuelCategory(ledger);
    // Já aconteceu: vale como recebido ou pago no próprio dia, a não ser que alguém tenha marcado outra data.
    const settled = draft.method !== 'credit' && (editing && !editing.cardId ? editing.settled : true);
    // No cartão, a data gravada é a do pagamento da fatura, que não serve para outra forma.
    const own = editing?.settled && !editing.cardId && editing.settledOn !== editing.date ? editing.settledOn : null;
    const final: EntryDraft = { ...draft, settled, settledOn: settled ? own ?? draft.date : null };
    const errors: Errors = validateDraft(final, next.ledger, editing ?? undefined);
    const pending = editing && !editing.cardId && !editing.settled;
    if (!errors.date && !pending && isDate(draft.date) && draft.date > today) errors.date = 'Essa data ainda não chegou.';
    return { ...next, draft: final, errors };
  };
  const errors: Errors = submitted ? resolve().errors : {};
  const invoice = invoiceFor(draft, ledger).month;
  // Os dois podem registrar: avisa sem impedir, porque dois no mesmo dia são possíveis.
  const twin = isDate(draft.date) && ledger.db.entries.find((e) => (
    e.categoryId === draft.categoryId && e.date === draft.date && !e.skipped && e.id !== editing?.id));

  const save = () => {
    setSubmitted(true);
    const final = resolve();
    if (Object.keys(final.errors).length) return;
    const ops = () => [...final.ops, ...(editing
      ? updateEntry(editing, final.draft, 'one', final.ledger) : createEntry(final.draft, final.ledger))];
    if (run(ops, uber ? 'Dia de Uber salvo' : 'Abastecimento salvo', ledger)) closeEditor();
  };

  if (deleting && editing) {
    return (
      <Sheet title={uber ? 'Apagar este dia?' : 'Apagar este abastecimento?'} onClose={() => setDeleting(false)}>
        <div className="choices">
          <button className="danger" onClick={() => { if (run(() => deleteEntry(editing, 'one', ledger), 'Lançamento apagado', ledger)) closeEditor(); }}>
            <strong>Apagar</strong><span>Sai também de {uber ? 'Entradas' : 'Saídas'}. Você ainda poderá desfazer logo em seguida.</span>
          </button>
          <button onClick={() => setDeleting(false)}><strong>Manter</strong></button>
        </div>
      </Sheet>
    );
  }

  const fields = { draft, errors, set };
  return (
    <Sheet title={uber ? (editing ? 'Editar dia de Uber' : 'Dia de Uber') : editing ? 'Editar abastecimento' : 'Abastecimento'}
      onClose={closeEditor} onSubmit={save}
      footer={
        <>
          {editing && <button type="button" className="btn text danger" onClick={() => setDeleting(true)}>Apagar</button>}
          <button className="btn primary grow">{editing ? 'Salvar' : 'Adicionar'}</button>
        </>
      }>
      <div className={`amount-field ${errors.amount ? 'invalid' : ''}`}>
        <MoneyInput value={draft.amount} onChange={(amount) => set({ amount })} autoFocus={!editing}
          label={uber ? 'Valor bruto recebido' : 'Valor total pago'} />
        {errors.amount && <span className="field-error" role="alert">{errors.amount}</span>}
        <span className="field-hint">
          {uber && draft.amount && draft.fuel ? `Líquido estimado de ${formatMoney(draft.amount - draft.fuel)}`
            : uber ? 'Valor bruto recebido no dia' : 'Valor total pago no posto'}
        </span>
      </div>
      {errors.categoryId && <p className="note bad" role="alert">{errors.categoryId.replace('Escolha outra.', 'Reative em Configurações.')}</p>}
      {twin && <p className="note">Já existe {uber ? 'um ganho' : 'um abastecimento'} de {formatMoney(twin.amount + (twin.costs ?? 0))} em {dayLabel(twin.date)}.</p>}
      <div className="form-grid">
        <Field label={uber ? 'Dia trabalhado' : 'Data'} error={errors.date ?? errors.settledOn}>
          <input type="date" max={today} value={draft.date} onChange={(e) => set({ date: e.target.value })} />
        </Field>
        {uber ? !editing?.costs && <FuelCostField {...fields} /> : <LitersField {...fields} />}
        {!uber && <PaymentFields {...fields} ledger={ledger} editing={editing} />}
        <Field label="Observação (opcional)" wide error={errors.notes}>
          <textarea rows={2} maxLength={500} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
      </div>
      {invoice && invoice !== monthOf(draft.date) && (
        <p className="note">No cartão, este valor pesa nas saídas de {monthName(invoice)}, quando a fatura vence.</p>
      )}
    </Sheet>
  );
}
