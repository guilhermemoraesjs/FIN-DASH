import { CreditCard } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../app/state';
import { dayLabel, lateLabel } from '../domain/dates';
import type { Bill } from '../domain/ledger';
import { EntryRow } from './EntryRow';
import { CheckButton, cx, Money, PersonBadge } from './kit';
import { PayInvoice } from './PayInvoice';

/** Compromisso do mês: uma despesa ou uma fatura inteira. `agenda` troca a data por categoria e forma de pagamento. */
export function BillRow({ bill, agenda }: { bill: Bill; agenda?: boolean }) {
  const { today } = useApp();
  const [paying, setPaying] = useState(false);
  if (bill.type === 'expense') return <EntryRow item={bill.occurrence} agenda={agenda} />;
  const { invoice } = bill;
  const paid = invoice.status === 'paid';
  const late = !paid && invoice.due < today;
  return (
    <li className={cx('row', paid && 'settled')}>
      <CheckButton checked={paid} disabled={paid}
        label={paid ? `Fatura ${invoice.card.name} paga` : `Pagar fatura ${invoice.card.name}`}
        onClick={() => setPaying(true)} />
      <a className="row-main" href={`#/cartoes/${invoice.card.id}/${invoice.month}`}>
        <span className="cat-icon"><CreditCard size={18} strokeWidth={1.8} aria-hidden /></span>
        <span className="row-text">
          <strong>Fatura {invoice.card.name}</strong>
          <span>
            {(late || !agenda) && <em className={cx(late && 'late')}>{late ? agenda ? lateLabel(invoice.due, today) : `Atrasada, ${dayLabel(invoice.due)}` : dayLabel(invoice.due)}</em>}
            <PersonBadge id={invoice.card.person} />
            {invoice.paid > 0 && !paid && <em>pago <Money value={invoice.paid} /></em>}
          </span>
          {agenda && <span>Cartão de crédito, {invoice.items.length === 1 ? '1 compra' : `${invoice.items.length} compras`}</span>}
        </span>
        <Money value={paid ? invoice.total : invoice.pending} className="row-amount" />
      </a>
      {paying && <PayInvoice invoice={invoice} onClose={() => setPaying(false)} />}
    </li>
  );
}
