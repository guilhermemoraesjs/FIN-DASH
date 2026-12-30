import { useState } from 'react';
import { useApp } from '../app/state';
import { payInvoice } from '../domain/commands';
import { fullDate, monthName } from '../domain/dates';
import type { Invoice } from '../domain/ledger';
import { Field, MoneyInput, Money, Sheet } from './kit';

export function PayInvoice({ invoice, onClose }: { invoice: Invoice; onClose(): void }) {
  const { ledger, today, run } = useApp();
  const [amount, setAmount] = useState(invoice.pending);
  const [date, setDate] = useState(today);
  const accounts = ledger.db.accounts.filter((a) => a.active);
  const [accountId, setAccountId] = useState('');
  return (
    <Sheet
      title={`Pagar fatura de ${monthName(invoice.month)}`}
      onClose={onClose}
      onSubmit={() => {
        if (run(() => payInvoice(invoice, amount, date, accountId || null, today), 'Pagamento registrado')) onClose();
      }}
      footer={<button className="btn primary grow">Registrar pagamento</button>}
    >
      <div className="amount-field">
        <MoneyInput value={amount} onChange={setAmount} label="Valor pago" />
        <span className="field-hint">Falta pagar <Money value={invoice.pending} />, vence em {fullDate(invoice.due)}</span>
      </div>
      <div className="form-grid">
        <Field label="Data do pagamento">
          <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </Field>
        {accounts.length > 0 && (
          <Field label="Conta usada">
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Não informar</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
        )}
      </div>
      <p className="note">O pagamento dá baixa nas compras desta fatura. Elas já contam como despesa, então nada é somado de novo.</p>
    </Sheet>
  );
}
