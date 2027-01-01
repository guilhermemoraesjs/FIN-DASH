import { useMemo, useState } from 'react';
import { useApp, type EditorRequest } from '../app/state';
import {
  createEntry, deleteEntry, draftFrom, updateEntry, validateDraft, ValidationError,
  type EntryDraft, type Errors, type Scope,
} from '../domain/commands';
import { addMonths, dateIn, dayOf, isDate, monthLabel, monthOf } from '../domain/dates';
import { INTERVAL_LABEL, NATURE_LABEL, NEED_LABEL } from '../domain/labels';
import { packLots } from '../data/restore';
import { Ledger, suggestedNeed } from '../domain/ledger';
import { applyWrites, toChange } from '../domain/merge';
import { formatMoney, splitCents } from '../domain/money';
import { ownCategory, renameAll } from '../domain/names';
import { FUEL, isGuis, SHIFT, TATI_SALARY, UBER } from '../domain/seed';
import { expenseExists, registerExpense } from '../domain/shopping';
import { normalize } from '../domain/text';
import { PEOPLE, type Nature, type Need } from '../domain/types';
import { FuelCostField, invoiceFor, LitersField, optionName, PaymentFields, withInvoice } from './entryFields';
import { Field, MoneyInput, PersonBadge, Segmented, Sheet, Switch } from './kit';

const options = <T extends string>(labels: Record<T, string>) =>
  (Object.entries(labels) as [T, string][]).map(([value, label]) => ({ value, label }));

/** Escolha de “Outra entrada” na lista de fontes. */
const OWN = '+';

const personOptions = PEOPLE.map((p) => ({ value: p.id, label: p.name }));

export function EntryEditor({ request }: { request: EditorRequest }) {
  const { ledger: live, today, month, me, run, notify, closeEditor, status } = useApp();
  // O painel inteiro trabalha sobre o que a pessoa viu ao abrir; diferenças são tratadas no envio.
  const [ledger] = useState(live);
  const editing = request.mode === 'edit' ? request.item : null;
  const purchase = request.mode === 'new' ? request.purchase : undefined;
  const kind = editing?.kind ?? (request.mode === 'new' ? request.kind : 'expense');
  const isExpense = kind === 'expense';
  const inSeries = Boolean(editing?.seriesId);

  const [draft, setDraft] = useState<EntryDraft>(() => {
    if (editing) return draftFrom(editing);
    const cardId = request.mode === 'new' ? request.cardId ?? null : null;
    const income = ledger.categories.find((c) => c.id === `inc-salario-${me}` && c.active);
    return {
      kind, description: '', amount: 0, person: me,
      categoryId: isExpense ? '' : income?.id ?? '', notes: '', tag: '',
      nature: isExpense ? 'variable' : null, method: isExpense ? (cardId ? 'credit' : 'pix') : null,
      accountId: null, cardId,
      date: month === monthOf(today) ? today : dateIn(month, 1),
      invoiceMonth: null, settled: false, settledOn: null, repeat: 'none', intervalMonths: 1,
      endMonth: null, installments: 2, firstInstallment: 1, amountMode: 'total',
      ...(request.mode === 'new' ? request.preset : {}),
    };
  });
  const [natureTouched, setNatureTouched] = useState(Boolean(editing));
  /** Nome da fonte nova; null = uma da lista. */
  const [own, setOwn] = useState<string | null>(null);
  const [ownExtra, setOwnExtra] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [scope, setScope] = useState<Scope>('one');
  const [deleting, setDeleting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Errors>({});

  const set = (patch: Partial<EntryDraft>) => {
    setServerErrors({});
    setDraft((d) => {
      const next = withInvoice(d, patch);
      if (patch.repeat && !natureTouched && isExpense) {
        next.nature = patch.repeat === 'recurring' ? 'fixed' : 'variable';
      }
      return next;
    });
  };

  const need = draft.need ?? suggestedNeed(ledger.category(draft.categoryId));
  /** O que será salvo, já com a fonte nova e a classificação que está na tela. */
  const resolve = () => {
    const source = own?.trim() ? ownCategory(ledger, kind, own, status.limited ? {} : { extra: ownExtra }) : null;
    const categoryId = own === null ? draft.categoryId : source?.category.id ?? '';
    const ops = source?.ops ?? [];
    const next = ops.length
      ? new Ledger(applyWrites(ledger.db, ops.map((op) => ({ collection: 'categories', id: source!.category.id, doc: op.type === 'set' ? op.doc : null }))), today) : ledger;
    const full: EntryDraft = {
      ...draft, categoryId,
      description: draft.description.trim() || (isExpense ? '' : next.category(categoryId)?.name ?? ''),
      ...(isExpense && !status.limited ? { need } : {}),
    };
    return { ops, ledger: next, draft: full, errors: validateDraft(inSeries ? { ...full, repeat: 'none' } : full, next, editing ?? undefined) };
  };
  const errors: Errors = submitted ? { ...resolve().errors, ...serverErrors } : serverErrors;
  const onCredit = draft.method === 'credit';
  const invoice = invoiceFor(draft, ledger).month;
  const tags = useMemo(() => ledger.tags(), [ledger]);
  const names = useMemo(() => ledger.names(kind), [ledger, kind]);
  // Só registros antigos descontavam custos do valor. No Uber, a gasolina do dia é informativa.
  const asksCosts = Boolean(editing?.costs) && draft.repeat === 'none' && !status.limited;
  const asksFuel = !asksCosts && draft.categoryId === UBER && own === null && draft.repeat === 'none' && !inSeries;
  const asksLiters = draft.categoryId === FUEL && draft.repeat === 'none' && !inSeries;
  const guis = own === null && isGuis(draft.categoryId);
  const others = useMemo(() => {
    if (!editing) return 0;
    const same = (name: string) => normalize(name) === normalize(editing.description);
    return ledger.db.entries.filter((e) => e.kind === kind && !e.skipped && e.id !== editing.id && same(e.description)).length +
      ledger.db.series.filter((s) => s.kind === kind && s.revisions.some((r) => same(r.description))).length;
  }, [ledger, editing, kind]);
  const renamed = editing !== null && draft.description.trim() !== '' && draft.description.trim() !== editing.description;

  /** Salário e plantão da Tati já vêm com ela como responsável. */
  const pick = (categoryId: string) =>
    set({ categoryId, ...(!editing && [TATI_SALARY, SHIFT].includes(categoryId) ? { person: 'tati' as const } : {}) });

  /** Nome já usado: aproveita a categoria e a classificação da última vez, se nada foi escolhido. */
  const rename = (description: string) => {
    const known = isExpense && !editing && !draft.categoryId ? names.find((n) => n.description === description) : undefined;
    const category = known && ledger.category(known.categoryId);
    set({ description, ...(category?.active ? { categoryId: category.id, need: known!.need, nature: natureTouched ? draft.nature : known!.nature } : {}) });
  };
  const invoicePaid = editing?.cardId && editing.settled;

  const save = () => {
    setSubmitted(true);
    const final = resolve();
    if (Object.keys(final.errors).length) return;
    // O outro pode ter registrado a mesma compra com este painel aberto.
    const current = purchase && live.db.purchases.find((p) => p.id === purchase.id);
    if (current && expenseExists(live.db, current)) {
      notify('Esta compra já foi registrada como despesa.', 'error');
      return closeEditor();
    }
    const ok = run(() => {
      try {
        const ops = [...final.ops, ...(editing
          ? updateEntry(editing, final.draft, scope, final.ledger)
          : purchase ? registerExpense(purchase, final.draft, final.ledger, today) : createEntry(final.draft, final.ledger))];
        if (!renaming || !renamed) return ops;
        const all = renameAll(ledger, kind, editing.description, draft.description, ops);
        // Uma gravação só: ou todos mudam de nome, ou nenhum.
        if (packLots(toChange(ledger.db, all, '').parts).length > 1) throw new Error('São lançamentos demais para renomear de uma vez. Desmarque essa opção.');
        return all;
      } catch (e) {
        if (e instanceof ValidationError) setServerErrors(e.errors);
        throw e;
      }
    }, purchase ? 'Despesa registrada e item comprado' : editing ? 'Alteração salva' : isExpense ? 'Despesa adicionada' : 'Entrada adicionada', ledger);
    if (ok) closeEditor();
  };

  const remove = (which: Scope) => {
    if (run(() => deleteEntry(editing!, which, ledger), 'Lançamento apagado', ledger)) closeEditor();
  };

  if (deleting && editing) {
    const installments = Boolean(editing.installment);
    return (
      <Sheet title={`Apagar “${editing.description}”?`} onClose={() => setDeleting(false)}>
        <div className="choices">
          {inSeries ? (
            <>
              <button onClick={() => remove('one')}>
                <strong>Só este</strong><span>Os outros {installments ? 'meses da compra' : 'meses'} continuam.</span>
              </button>
              <button onClick={() => remove('following')}>
                <strong>Este e os próximos</strong><span>O que veio antes continua registrado.</span>
              </button>
              <button className="danger" onClick={() => remove('all')}>
                <strong>{installments ? 'A compra inteira' : 'Todos os meses'}</strong>
                <span>Apaga inclusive os que já foram {isExpense ? 'pagos' : 'recebidos'}.</span>
              </button>
            </>
          ) : (
            <button className="danger" onClick={() => remove('one')}>
              <strong>Apagar</strong><span>Você ainda poderá desfazer logo em seguida.</span>
            </button>
          )}
          <button onClick={() => setDeleting(false)}><strong>Manter</strong></button>
        </div>
      </Sheet>
    );
  }

  const preview = describe();
  function describe(): string | null {
    if (!draft.amount || !isDate(draft.date)) return null;
    const start = invoice ?? monthOf(draft.date);
    if (draft.repeat === 'installments') {
      const { installments: n, firstInstallment: first } = draft;
      if (!(n >= 2 && first >= 1 && first <= n)) return null;
      const each = draft.amountMode === 'each' ? draft.amount : splitCents(draft.amount, n).base;
      const left = n - first + 1;
      return `${left} ${left === 1 ? 'parcela' : 'parcelas'} de ${formatMoney(each)}, até ${monthLabel(addMonths(start, left - 1)).toLowerCase()}`;
    }
    if (draft.repeat === 'recurring') {
      return `${formatMoney(draft.amount)}, ${INTERVAL_LABEL[draft.intervalMonths].toLowerCase()} a partir de ${monthLabel(start).toLowerCase()}`;
    }
    return null;
  }

  return (
    <Sheet
      title={editing ? (isExpense ? 'Editar despesa' : 'Editar entrada') : isExpense ? 'Nova despesa' : 'Nova entrada'}
      onClose={closeEditor}
      onSubmit={save}
      footer={
        <>
          {editing && <button type="button" className="btn text danger" onClick={() => setDeleting(true)}>Apagar</button>}
          <button className="btn primary grow">{editing ? 'Salvar' : 'Adicionar'}</button>
        </>
      }
    >
      <div className={`amount-field ${errors.amount ? 'invalid' : ''}`}>
        <MoneyInput value={draft.amount} onChange={(amount) => set({ amount })} label="Valor em reais" autoFocus={!editing && !draft.amount} />
        {errors.amount && <span className="field-error" role="alert">{errors.amount}</span>}
        {preview && <span className="field-hint">{preview}</span>}
        {asksCosts && draft.costs! > 0 && draft.amount > draft.costs! && (
          <span className="field-hint">Líquido de {formatMoney(draft.amount - draft.costs!)}</span>
        )}
        {asksFuel && draft.fuel! > 0 && draft.amount > 0 && (
          <span className="field-hint">Líquido estimado de {formatMoney(draft.amount - draft.fuel!)}</span>
        )}
      </div>

      {editing?.installment && (
        <p className="note">Parcela {editing.installment.number} de {editing.installment.total}</p>
      )}
      {invoicePaid && <p className="note">A fatura desta compra já foi paga. Alterar o valor muda o total da fatura.</p>}

      <div className="form-grid">
        <Field label={isExpense ? 'Nome da despesa' : 'Descrição'} error={errors.description} wide>
          <input value={draft.description} maxLength={100} autoComplete="off" list="names"
            placeholder={isExpense ? 'Ex.: Aluguel' : 'Igual à fonte, se ficar vazio'}
            onChange={(e) => rename(e.target.value)} />
        </Field>
        <datalist id="names">{names.slice(0, 100).map((n) => <option key={n.description} value={n.description} />)}</datalist>
        {renamed && others > 0 && (
          <div className="wide">
            <Switch label="Mudar também nos outros com este nome" checked={renaming} onChange={setRenaming} />
          </div>
        )}
        <Field label={isExpense ? 'Categoria' : 'Fonte'} error={own === null ? errors.categoryId : undefined}>
          <select value={own === null ? draft.categoryId : OWN}
            onChange={(e) => { setOwn(e.target.value === OWN ? own ?? '' : null); if (e.target.value !== OWN) pick(e.target.value); }}>
            <option value="" disabled>Escolher</option>
            {ledger.categories
              .filter((c) => c.kind === kind && (c.active || c.id === editing?.categoryId) && !(status.limited && c.id === SHIFT))
              .map((c) => <option key={c.id} value={c.id}>{optionName(c)}</option>)}
            {!isExpense && <option value={OWN}>Outra entrada…</option>}
          </select>
        </Field>
        {own !== null && (
          <>
            <Field label="Nome da fonte" error={errors.categoryId && 'Dê um nome à fonte.'} hint="Fica na lista para usar de novo.">
              <input value={own} maxLength={40} autoComplete="off" placeholder="Ex.: Venda, presente, reembolso" onChange={(e) => setOwn(e.target.value)} />
            </Field>
            {!status.limited && (
              <div className="wide"><Switch label="Conta como renda extra" checked={ownExtra} onChange={setOwnExtra} /></div>
            )}
          </>
        )}
        <Field label={onCredit ? 'Data da compra' : isExpense ? 'Vencimento' : own !== null ? 'Data prevista' : draft.categoryId === UBER ? 'Dia trabalhado' : draft.categoryId === SHIFT ? 'Data do plantão' : 'Data prevista'} error={errors.date}>
          <input type="date" value={draft.date} onChange={(e) => set({ date: e.target.value })} />
        </Field>
        <div className="field">
          <span className="field-label">Responsável</span>
          {guis ? <p className="fixed-person"><PersonBadge id="gui" /></p>
            : <Segmented label="Responsável" value={draft.person} options={personOptions} onChange={(person) => set({ person })} />}
        </div>

        <PaymentFields ledger={ledger} draft={draft} errors={errors} editing={editing} set={set} />
        {asksCosts && (
          <Field label="Custos (opcional)" error={errors.costs} hint="Descontados do valor. Não cadastre de novo em Saídas.">
            <MoneyInput value={draft.costs ?? 0} onChange={(costs) => set({ costs })} />
          </Field>
        )}
        {asksFuel && <FuelCostField draft={draft} errors={errors} set={set} />}
        {asksLiters && <LitersField draft={draft} errors={errors} set={set} />}
        {isExpense && !status.limited && (
          <div className="field">
            <span className="field-label">Classificação</span>
            <Segmented<Need> label="Classificação" value={need} options={options(NEED_LABEL)} onChange={(value) => set({ need: value })} />
          </div>
        )}
        {isExpense && (
          <div className="field">
            <span className="field-label">Tipo</span>
            <Segmented<Nature> label="Tipo da despesa" value={draft.nature ?? 'variable'} options={options(NATURE_LABEL)}
              onChange={(nature) => { setNatureTouched(true); set({ nature }); }} />
          </div>
        )}
      </div>

      {!inSeries && (
        <section className="form-section">
          <span className="field-label">Repetição</span>
          <Segmented label="Repetição" value={draft.repeat}
            options={[
              { value: 'none', label: 'Não repete' },
              { value: 'recurring', label: 'Recorrente' },
              ...(isExpense ? [{ value: 'installments' as const, label: 'Parcelada' }] : []),
            ]}
            onChange={(repeat) => set({ repeat })} />
          {draft.repeat === 'recurring' && (
            <div className="form-grid">
              <Field label="Frequência" error={errors.intervalMonths}>
                <select value={draft.intervalMonths} onChange={(e) => set({ intervalMonths: Number(e.target.value) })}>
                  {Object.entries(INTERVAL_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </select>
              </Field>
              <Field label="Último mês (opcional)" error={errors.endMonth}>
                <input type="month" value={draft.endMonth ?? ''} onChange={(e) => set({ endMonth: e.target.value || null })} />
              </Field>
            </div>
          )}
          {draft.repeat === 'installments' && (
            <div className="form-grid">
              <Field label="Número de parcelas" error={errors.installments}>
                <input type="number" inputMode="numeric" min={2} max={480} value={draft.installments || ''}
                  onChange={(e) => set({ installments: Number(e.target.value) })} />
              </Field>
              <Field label="Começar da parcela" error={errors.firstInstallment}
                hint="Use se a compra já está em andamento.">
                <input type="number" inputMode="numeric" min={1} value={draft.firstInstallment || ''}
                  onChange={(e) => set({ firstInstallment: Number(e.target.value) })} />
              </Field>
              <div className="field wide">
                <span className="field-label">O valor informado é</span>
                <Segmented label="O valor informado é" value={draft.amountMode}
                  options={[{ value: 'total', label: 'Total da compra' }, { value: 'each', label: 'De cada parcela' }]}
                  onChange={(amountMode) => set({ amountMode })} />
              </div>
            </div>
          )}
        </section>
      )}

      {!onCredit && (
        <section className="form-section">
          <Switch label={isExpense ? 'Já foi paga' : 'Já foi recebida'} checked={draft.settled}
            onChange={(settled) => set({
              settled,
              settledOn: settled ? draft.settledOn ?? (draft.date <= today ? draft.date : today) : null,
            })} />
          {draft.settled && (
            <Field label={isExpense ? 'Paga em' : 'Recebida em'} error={errors.settledOn}>
              <input type="date" max={today} value={draft.settledOn ?? ''} onChange={(e) => set({ settledOn: e.target.value })} />
            </Field>
          )}
        </section>
      )}

      <details className="form-section" open={Boolean(draft.tag || draft.notes) || (request.mode === 'new' && Boolean(request.preset))}>
        <summary>Etiqueta e observações</summary>
        <div className="form-grid">
          <Field label="Etiqueta" wide hint="Reúne gastos de categorias diferentes, como “Viagem Europa”.">
            <input value={draft.tag} maxLength={40} list="tags" autoComplete="off" onChange={(e) => set({ tag: e.target.value })} />
          </Field>
          <datalist id="tags">{tags.map((t) => <option key={t} value={t} />)}</datalist>
          <Field label="Observações" wide>
            <textarea rows={2} maxLength={500} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </div>
      </details>

      {inSeries && (
        <section className="form-section">
          <span className="field-label">Aplicar alteração a</span>
          <Segmented<Scope> label="Aplicar alteração a" value={scope}
            options={[{ value: 'one', label: 'Só este' }, { value: 'following', label: 'Este e os próximos' }]}
            onChange={setScope} />
          {scope === 'following' && (
            <p className="field-hint">
              Vale no dia {isDate(draft.date) ? dayOf(draft.date) : '—'} de cada mês. O que já foi pago não muda.
            </p>
          )}
        </section>
      )}
    </Sheet>
  );
}
