import { useState } from 'react';
import { isArchived } from '../domain/archive';
import { invoiceDates, invoiceMonthFor } from '../domain/cards';
import type { EntryDraft, Errors } from '../domain/commands';
import { addMonths, dayLabel, isDate, monthLabel, monthOf } from '../domain/dates';
import { formatPrice, litersInput, parseLiters, pricePerLiter } from '../domain/fuel';
import { METHOD_LABEL } from '../domain/labels';
import type { Ledger } from '../domain/ledger';
import type { Account, Card, Category, Occurrence, PaymentMethod } from '../domain/types';
import { Field, MoneyInput } from './kit';

/** Campos usados tanto no formulário completo quanto no curto, de Uber e de Gasolina. */
interface FieldsProps {
  draft: EntryDraft;
  errors: Errors;
  set(patch: Partial<EntryDraft>): void;
}

export const optionName = (doc: Card | Account | Category) => (isArchived(doc) ? `${doc.name} (${'closingDay' in doc ? 'arquivado' : 'arquivada'})` : doc.name);

/** Mudou a data ou o cartão: a fatura volta a ser calculada pelo fechamento. */
export const withInvoice = (draft: EntryDraft, patch: Partial<EntryDraft>): EntryDraft => ({
  ...draft, ...patch, ...('date' in patch || 'cardId' in patch || 'method' in patch ? { invoiceMonth: null } : {}),
});

export function invoiceFor(draft: EntryDraft, ledger: Ledger) {
  const card = draft.method === 'credit' ? ledger.card(draft.cardId) : undefined;
  const auto = card && isDate(draft.date) ? invoiceMonthFor(draft.date, card) : null;
  return { card, auto, month: draft.invoiceMonth ?? auto };
}

/** Forma de pagamento, cartão e fatura (só despesas) e conta. */
export function PaymentFields({ ledger, draft, errors, editing, set }: FieldsProps & { ledger: Ledger; editing: Occurrence | null }) {
  const isExpense = draft.kind === 'expense';
  const onCredit = draft.method === 'credit';
  const { card, auto, month: invoice } = invoiceFor(draft, ledger);
  // Arquivado só aparece no lançamento que já o usava.
  const accounts = ledger.db.accounts.filter((a) => a.active || a.id === editing?.accountId);
  const cards = ledger.db.cards.filter((c) => c.active || c.id === editing?.cardId);
  return (
    <>
      {isExpense && (
        <Field label="Forma de pagamento" error={errors.method}>
          <select value={draft.method ?? ''}
            onChange={(e) => {
              const method = e.target.value as PaymentMethod;
              set({ method, cardId: method === 'credit' ? draft.cardId ?? (cards.length === 1 ? cards[0].id : null) : null });
            }}>
            {Object.entries(METHOD_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
      )}
      {isExpense && onCredit && (
        <Field label="Cartão" error={errors.cardId}
          hint={cards.length ? undefined : 'Cadastre um cartão em “Cartões e contas”.'}>
          <select value={draft.cardId ?? ''} onChange={(e) => set({ cardId: e.target.value })}>
            <option value="" disabled>Escolher</option>
            {cards.map((c) => <option key={c.id} value={c.id}>{optionName(c)}</option>)}
          </select>
        </Field>
      )}
      {card && auto && invoice && (
        <Field label="Entra na fatura" error={errors.invoiceMonth}
          hint={`Vence em ${dayLabel(invoiceDates(invoice, card).due)}`}>
          <select value={invoice} onChange={(e) => set({ invoiceMonth: e.target.value })}>
            {[-1, 0, 1].map((n) => addMonths(auto, n))
              .concat(invoice)
              .filter((m, i, all) => all.indexOf(m) === i && m >= monthOf(draft.date))
              .sort()
              .map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
        </Field>
      )}
      {!onCredit && accounts.length > 0 && (
        <Field label={isExpense ? 'Conta usada' : 'Conta de destino'} error={errors.accountId}>
          <select value={draft.accountId ?? ''} onChange={(e) => set({ accountId: e.target.value || null })}>
            <option value="">Não informar</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{optionName(a)}</option>)}
          </select>
        </Field>
      )}
    </>
  );
}

export const FuelCostField = ({ draft, errors, set }: FieldsProps) => (
  <Field label="Gasolina do dia (opcional)" error={errors.fuel} hint="Só para calcular o líquido. O gasto real é o abastecimento, em Gasolina.">
    <MoneyInput value={draft.fuel ?? 0} onChange={(fuel) => set({ fuel })} />
  </Field>
);

export function LitersField({ draft, errors, set }: FieldsProps) {
  const [text, setText] = useState(draft.liters ? litersInput(draft.liters) : '');
  return (
    <Field label="Litros (opcional)" error={errors.liters}
      hint={draft.liters && draft.amount ? formatPrice(pricePerLiter(draft.amount, draft.liters)) : 'Calcula o preço por litro.'}>
      <input inputMode="decimal" autoComplete="off" placeholder="0" value={text}
        onChange={(e) => {
          const next = e.target.value.replace(/[^\d.,]/g, '');
          setText(next);
          set({ liters: parseLiters(next) });
        }} />
    </Field>
  );
}
