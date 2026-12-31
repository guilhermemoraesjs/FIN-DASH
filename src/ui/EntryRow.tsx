import { Repeat } from 'lucide-react';
import { useApp } from '../app/state';
import { setSettled } from '../domain/commands';
import { dayLabel, lateLabel } from '../domain/dates';
import { formatLiters } from '../domain/fuel';
import { METHOD_LABEL } from '../domain/labels';
import { normalize } from '../domain/text';
import type { Occurrence } from '../domain/types';
import { CategoryIcon } from './icons';
import { CheckButton, cx, Money, PersonBadge } from './kit';

/** Linha de lançamento. Compras no cartão não têm "pagar": quem paga é a fatura. */
export function EntryRow({ item, showCheck = true, agenda }: { item: Occurrence; showCheck?: boolean; agenda?: boolean }) {
  const { ledger, today, run, openEditor } = useApp();
  const category = ledger.category(item.categoryId);
  const income = item.kind === 'income';
  const late = !item.settled && item.dueDate < today && !item.cardId;
  const source = income && category && normalize(category.name) !== normalize(item.description) ? category.name : null;
  const done = income ? 'recebido' : 'pago';
  return (
    <li className={cx('row', item.settled && !item.cardId && 'settled')}>
      {showCheck && !item.cardId && (
        <CheckButton
          checked={item.settled}
          label={item.settled ? `Desmarcar ${item.description} como ${done}` : `Marcar ${item.description} como ${done}`}
          onClick={() => run(
            () => setSettled(item, !item.settled, today),
            item.settled ? 'Voltou para pendente' : income ? 'Marcada como recebida' : 'Marcada como paga')}
        />
      )}
      <button className="row-main" onClick={() => openEditor({ mode: 'edit', item })}>
        <CategoryIcon name={category?.icon} />
        <span className="row-text">
          <strong>{item.description}</strong>
          <span>
            {(late || !agenda) && <em className={cx(late && 'late')}>{late ? agenda ? lateLabel(item.date, today) : `Atrasado, ${dayLabel(item.date)}` : dayLabel(item.date)}</em>}
            <PersonBadge id={item.person} />
            {source && <em>{source}</em>}
            {item.costs !== undefined && <em>custos de <Money value={item.costs} /></em>}
            {item.fuel !== undefined && <em>gasolina de <Money value={item.fuel} /></em>}
            {item.liters !== undefined && <em>{formatLiters(item.liters)}</em>}
            {item.installment && <em>{item.installment.number} de {item.installment.total}</em>}
            {item.recurring && <em className="again"><span className="word">Recorrente </span><Repeat size={12} aria-hidden /></em>}
            {item.tag && <em className="tag">{item.tag}</em>}
          </span>
          {agenda && <span>{[category?.name, item.method && METHOD_LABEL[item.method]].filter(Boolean).join(', ')}</span>}
        </span>
        <Money value={item.amount} className="row-amount" />
      </button>
    </li>
  );
}
