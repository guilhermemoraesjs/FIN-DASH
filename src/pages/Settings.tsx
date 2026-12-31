import { Download, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { useApp } from '../app/state';
import { applyTheme, readTheme, type Theme } from '../app/theme';
import { exportBackup, exportCsv, parseBackup } from '../domain/backup';
import { addMonths, monthRange, monthsBetween, today as currentDay } from '../domain/dates';
import { ownCategory } from '../domain/names';
import { isExtra, SHIFT, UBER } from '../domain/seed';
import { normalize } from '../domain/text';
import { personName, type Category, type EntryKind } from '../domain/types';
import { CATEGORY_ICONS, CategoryIcon } from '../ui/icons';
import { download } from '../ui/download';
import { Leave } from '../ui/Leave';
import { Releases } from '../ui/Releases';
import { Restore } from '../ui/Restore';
import type { RestorePlan } from '../data/restore';
import { ArchiveButton, ArchiveNote } from '../ui/Archive';
import { cx, Field, PageHeader, Segmented, Sheet, Switch } from '../ui/kit';

const SYNC_TEXT = {
  synced: 'Tudo salvo na nuvem',
  saving: 'Salvando alterações',
  offline: 'Sem conexão. As alterações serão enviadas quando a internet voltar.',
};

export function Settings({ view }: { view: string }) {
  const { ledger, me, store, status, today, notify, dismissToast, logout } = useApp();
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [kind, setKind] = useState<EntryKind>('expense');
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const [plan, setPlan] = useState<RestorePlan | null>(null);
  const [checking, setChecking] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const categories = ledger.categories.filter((c) => c.kind === kind).sort((a, b) => Number(b.active) - Number(a.active));

  const backup = () => {
    const content = exportBackup(ledger.db);
    download(`fin-dash-backup-${currentDay()}.json`, content, 'application/json');
    try {
      parseBackup(content);
    } catch (error) {
      notify(`O backup foi salvo, mas não poderá ser restaurado assim. ${(error as Error).message}`, 'error');
    }
  };

  const csv = () => {
    const first = ledger.firstMonth();
    const last = addMonths(today.slice(0, 7), 12);
    download(`fin-dash-${currentDay()}.csv`, exportCsv(ledger, monthRange(first, monthsBetween(first, last) + 1)), 'text/csv;charset=utf-8');
  };

  return (
    <>
      <PageHeader title="Configurações" />
      <div className="columns">
        <div className="stack">
          <section className="panel">
            <div className="panel-head"><h2>Categorias e fontes</h2><button className="link small" onClick={() => setEditing('new')}>Adicionar</button></div>
            <Segmented<EntryKind> label="Tipo" value={kind} onChange={setKind} options={[{ value: 'expense', label: 'Despesas' }, { value: 'income', label: 'Entradas' }]} />
            <ul className="rows">
              {categories.map((c) => (
                <li key={c.id} className={cx('row', !c.active && 'settled')}>
                  <button className="row-main" onClick={() => setEditing(c)}>
                    <CategoryIcon name={c.icon} />
                    <span className="row-text"><strong>{c.name}</strong></span>
                    <span className="muted">{!c.active ? 'Arquivada' : c.adjustable ? 'Ajustável' : isExtra(c) ? 'Renda extra' : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <div className="stack">
          <Releases focus={view === 'novidades'} />
          <section className="panel">
            <div className="panel-head"><h2>Aparência</h2></div>
            <Segmented<Theme> label="Aparência" value={theme} onChange={(t) => { setTheme(t); applyTheme(t); }}
              options={[{ value: 'auto', label: 'Automática' }, { value: 'light', label: 'Clara' }, { value: 'dark', label: 'Escura' }]} />
          </section>
          <section className="panel">
            <div className="panel-head"><h2>Dados</h2></div>
            <p className="caption">{SYNC_TEXT[status.sync]}</p>
            <div className="button-list">
              <button className="btn" onClick={backup}><Download size={16} />Baixar backup</button>
              <button className="btn" disabled={checking} onClick={() => file.current!.click()}><Upload size={16} />{checking ? 'Conferindo o arquivo' : 'Restaurar backup'}</button>
              <button className="btn" onClick={csv}><Download size={16} />Exportar lançamentos (CSV)</button>
            </div>
            <input ref={file} type="file" accept="application/json,.json" hidden aria-label="Arquivo de backup" onChange={async (e) => {
              const chosen = e.target.files?.[0];
              e.target.value = '';
              if (!chosen) return;
              dismissToast();
              setChecking(true);
              try {
                setPlan(await store.planRestore(parseBackup(await chosen.text())));
              } catch (error) {
                notify((error as Error).message, 'error');
              }
              setChecking(false);
            }} />
          </section>
          <section className="panel">
            <div className="panel-head"><h2>Acesso</h2></div>
            <p>Você está usando como <strong>{personName(me)}</strong>.</p>
            <p className="caption">Novos lançamentos já vêm com você como responsável.</p>
            {logout && <button className="btn" onClick={() => setLeaving(true)}>Sair</button>}
          </section>
        </div>
      </div>
      {editing && <CategoryForm category={editing === 'new' ? null : editing} kind={kind} onClose={() => setEditing(null)} />}
      {plan && <Restore plan={plan} onBackup={backup} onClose={() => setPlan(null)} />}
      {leaving && logout && <Leave onLeave={logout} onClose={() => setLeaving(false)} />}
    </>
  );
}

function CategoryForm({ category, kind, onClose }: { category: Category | null; kind: EntryKind; onClose(): void }) {
  const { ledger: live, run, status } = useApp();
  const [ledger] = useState(live);
  const [form, setForm] = useState<Category>(category ?? { id: '', kind, name: '', icon: 'dots', adjustable: false, active: true });
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<Category>) => setForm({ ...form, ...patch });
  const name = form.name.trim();
  const repeated = ledger.categories.find((c) => c.id !== form.id && c.kind === form.kind && normalize(c.name) === normalize(name));
  const error = !name ? 'Dê um nome.' : repeated ? (repeated.active ? 'Já existe uma com esse nome.' : 'Há uma arquivada com esse nome. Desarquive em vez de criar outra.') : undefined;
  return (
    <Sheet title={category ? 'Editar' : form.kind === 'expense' ? 'Nova categoria' : 'Nova fonte'} onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!error && run(() => {
          const { id: _id, ...rest } = form;
          return category ? [{ type: 'set', collection: 'categories', doc: { ...form, name } }] : ownCategory(ledger, form.kind, name, { ...rest, name }).ops;
        }, 'Categoria salva', ledger)) onClose();
      }}
      footer={<>
        {category && <ArchiveButton collection="categories" doc={category} seen={ledger} label="Categoria" onDone={onClose} />}
        <button className="btn primary grow">Salvar</button>
      </>}>
      <Field label="Nome" error={tried ? error : undefined}><input value={form.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} /></Field>
      <div className="field">
        <span className="field-label">Ícone</span>
        <div className="icon-grid" role="radiogroup" aria-label="Ícone">
          {Object.keys(CATEGORY_ICONS).map((id) => (
            <button type="button" key={id} role="radio" aria-checked={form.icon === id} aria-label={id} onClick={() => set({ icon: id })}><CategoryIcon name={id} /></button>
          ))}
        </div>
      </div>
      {form.kind === 'expense' && (
        <>
          <Switch label="Dá para reduzir" checked={form.adjustable} onChange={(adjustable) => set({ adjustable })} />
          <p className="field-hint">Categorias assim entram nas sugestões de ajuste do Planejamento.</p>
        </>
      )}
      {form.kind === 'income' && !status.limited && ![UBER, SHIFT].includes(form.id) && (
        <>
          <Switch label="Conta como renda extra" checked={isExtra(form)} onChange={(extra) => set({ extra })} />
          <p className="field-hint">As outras fontes são receitas previsíveis e diminuem a necessidade de renda extra.</p>
        </>
      )}
      {category && <ArchiveNote collection="categories" doc={category} seen={ledger} />}
    </Sheet>
  );
}
