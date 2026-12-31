import { useApp } from '../app/state';
import { isArchived, setArchived, type Archivable, type ArchivableCollection } from '../domain/archive';
import type { Ledger } from '../domain/ledger';
import type { Op } from '../domain/types';

const FIELD = { cards: 'cardId', accounts: 'accountId', categories: 'categoryId' } as const;

/** Arquiva ou desarquiva o cadastro como estava, sem levar junto o que foi digitado no formulário. */
export function ArchiveButton(props: { collection: ArchivableCollection; doc: Archivable; seen: Ledger; label: string; onDone(): void }) {
  const { run } = useApp();
  const { collection, doc, seen, label, onDone } = props;
  const archived = isArchived(doc);
  return (
    <button type="button" className="btn text" onClick={() => {
      const op = { type: 'set', collection, doc: setArchived(doc, !archived) } as Op;
      if (run(() => [op], `${label} ${archived ? 'de volta à lista' : archivedWord(collection)}`, seen)) onDone();
    }}>{archived ? 'Desarquivar' : 'Arquivar'}</button>
  );
}

const archivedWord = (collection: ArchivableCollection) => (collection === 'cards' ? 'arquivado' : 'arquivada');

export function ArchiveNote({ collection, doc, seen }: { collection: ArchivableCollection; doc: Archivable; seen: Ledger }) {
  const ongoing = collection === 'goals' ? 0 : seen.ongoing(FIELD[collection], doc.id);
  return (
    <p className="field-hint">
      {isArchived(doc)
        ? collection === 'goals' ? 'Arquivada: não recebe novos valores. O histórico e o que foi guardado continuam.'
          : `${collection === 'cards' ? 'Arquivado' : 'Arquivada'}: não aparece em novos lançamentos. O histórico continua.`
        : 'Arquivar tira das opções e mantém todo o histórico.'}
      {ongoing > 0 && ` ${ongoing === 1 ? '1 repetição ou parcelamento continua' : `${ongoing} repetições ou parcelamentos continuam`} aqui até você alterar o lançamento.`}
    </p>
  );
}
