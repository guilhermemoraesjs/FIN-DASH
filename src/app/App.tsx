import {
  ArrowDownLeft, ArrowUpRight, CalendarRange, Car, ChartNoAxesColumn, CreditCard, Ellipsis, Fuel as FuelIcon, House, LayoutGrid, Plus,
  Settings as SettingsIcon, ShoppingCart, Target, type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Cards } from '../pages/Cards';
import { Fuel, Uber, useQuickAdd } from '../pages/Drive';
import { Expenses } from '../pages/Expenses';
import { Goals } from '../pages/Goals';
import { Incomes } from '../pages/Incomes';
import { Overview } from '../pages/Overview';
import { Planning } from '../pages/Planning';
import { Reports } from '../pages/Reports';
import { Settings } from '../pages/Settings';
import { Shopping } from '../pages/Shopping';
import { Today } from '../pages/Today';
import { EntryEditor } from '../ui/EntryEditor';
import { QuickEditor } from '../ui/QuickEditor';
import { cx, Sheet } from '../ui/kit';
import { Logo } from '../ui/Logo';
import { Notices } from '../ui/Notices';
import { useApp } from './state';

const MODULES: { id: string; label: string; short?: string; icon: LucideIcon; primary?: boolean; daily?: boolean }[] = [
  { id: 'hoje', label: 'Hoje', icon: House, primary: true },
  { id: 'inicio', label: 'Visão geral', icon: LayoutGrid },
  { id: 'entradas', label: 'Entradas', icon: ArrowDownLeft, primary: true },
  { id: 'saidas', label: 'Saídas', icon: ArrowUpRight, primary: true },
  { id: 'compras', label: 'Compras', icon: ShoppingCart, daily: true },
  { id: 'uber', label: 'Uber', icon: Car, daily: true },
  { id: 'gasolina', label: 'Gasolina', icon: FuelIcon, daily: true },
  { id: 'planejamento', label: 'Planejamento', short: 'Plano', icon: CalendarRange, primary: true },
  { id: 'cartoes', label: 'Cartões e contas', icon: CreditCard },
  { id: 'relatorios', label: 'Relatórios', icon: ChartNoAxesColumn },
  { id: 'metas', label: 'Metas', icon: Target },
  { id: 'config', label: 'Configurações', icon: SettingsIcon },
];

/** No celular, o uso diário vem primeiro em Mais. */
const MORE = [...MODULES.filter((m) => m.daily), ...MODULES.filter((m) => !m.primary && !m.daily)];

const parse = () => location.hash.replace(/^#\/?/, '').split('/');

function useRoute() {
  const [parts, setParts] = useState(parse);
  useEffect(() => {
    const update = () => setParts(parse());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return { page: MODULES.some((m) => m.id === parts[0]) ? parts[0] : 'hoje', view: parts[1] ?? '', param: parts[2] ?? '' };
}

export function App() {
  const { page, view, param } = useRoute();
  const { editor, openEditor, news, status } = useApp();
  const [menu, setMenu] = useState<'add' | 'more' | null>(null);
  const [newPurchase, setNewPurchase] = useState(false);
  const main = useRef<HTMLElement>(null);
  const module = MODULES.find((m) => m.id === page)!;

  useEffect(() => {
    document.title = `${module.label} · FIN-DASH`;
    window.scrollTo(0, 0);
    setMenu(null);
    setNewPurchase(false);
  }, [module, view]);

  // Com novidade não vista, Configurações já abre nela.
  const hrefOf = (id: string) => (id === 'config' && news ? '#/config/novidades' : `#/${id}`);
  const mark = (show: boolean) => show && news && <i className="dot" role="img" aria-label="Novidades" />;

  const add = (kind: 'income' | 'expense') => {
    setMenu(null);
    openEditor({ mode: 'new', kind });
  };
  const openQuick = useQuickAdd();
  const addQuick = (kind: 'income' | 'expense') => {
    setMenu(null);
    openQuick(kind);
  };
  const shopping = page === 'compras' && !status.shoppingClosed;
  // Nas telas de um tipo só, a escolha já é óbvia.
  const quickAdd = () => {
    if (page === 'entradas') add('income');
    else if (page === 'saidas') add('expense');
    else if (shopping) setNewPurchase(true);
    else if (page === 'uber') addQuick('income');
    else if (page === 'gasolina') addQuick('expense');
    else setMenu('add');
  };

  return (
    <div className="app">
      <a className="skip" href="#conteudo" onClick={(e) => { e.preventDefault(); main.current?.focus(); }}>Ir para o conteúdo</a>
      <nav className="sidebar" aria-label="Módulos">
        <Logo /><Logo full />
        <button className="btn primary add" onClick={() => setMenu('add')}><Plus size={18} /><span>Novo lançamento</span></button>
        {MODULES.map((m) => (
          <a key={m.id} href={hrefOf(m.id)} aria-current={m.id === page ? 'page' : undefined} title={m.label}>
            <m.icon size={19} aria-hidden /><span>{m.label}</span>{mark(m.id === 'config')}
          </a>
        ))}
      </nav>

      <main id="conteudo" ref={main} tabIndex={-1}>
        <Notices />
        <div key={page} className="page">
          {page === 'hoje' && <Logo full className="mobile-brand" />}
          {page === 'hoje' && <Today />}
          {page === 'inicio' && <Overview />}
          {page === 'entradas' && <Incomes />}
          {page === 'saidas' && <Expenses view={view} />}
          {page === 'compras' && <Shopping adding={newPurchase} onAdding={setNewPurchase} />}
          {page === 'uber' && <Uber />}
          {page === 'gasolina' && <Fuel />}
          {page === 'planejamento' && <Planning view={view} param={param} />}
          {page === 'cartoes' && <Cards view={view} param={param} />}
          {page === 'relatorios' && <Reports />}
          {page === 'metas' && <Goals />}
          {page === 'config' && <Settings view={view} />}
        </div>
      </main>

      <button className="fab" aria-label={shopping ? 'Adicionar item' : 'Novo lançamento'} onClick={quickAdd}><Plus size={24} /></button>
      <nav className="tabbar" aria-label="Módulos">
        {MODULES.filter((m) => m.primary).map((m) => (
          <a key={m.id} href={`#/${m.id}`} aria-current={m.id === page ? 'page' : undefined}>
            <m.icon size={22} aria-hidden /><span>{m.short ?? m.label}</span>
          </a>
        ))}
        <button className={cx(!module.primary && 'on')} onClick={() => setMenu('more')} aria-haspopup="dialog">
          <Ellipsis size={22} aria-hidden /><span>Mais{mark(true)}</span>
        </button>
      </nav>

      {menu === 'add' && (
        <Sheet title="Novo lançamento" onClose={() => setMenu(null)}>
          <div className="choices">
            <button onClick={() => add('expense')}><strong>Despesa</strong><span>Conta, compra, parcela ou gasto no cartão</span></button>
            <button onClick={() => add('income')}><strong>Entrada</strong><span>Salário, plantão ou outra fonte</span></button>
            <button onClick={() => addQuick('income')}><strong>Dia de Uber</strong><span>Valor bruto e gasolina usada</span></button>
            <button onClick={() => addQuick('expense')}><strong>Abastecimento</strong><span>Valor pago no posto e litros</span></button>
          </div>
        </Sheet>
      )}
      {menu === 'more' && (
        <Sheet title="Mais" onClose={() => setMenu(null)}>
          <div className="more-list">
            {MORE.map((m) => (
              <a key={m.id} href={hrefOf(m.id)} onClick={() => setMenu(null)} aria-current={m.id === page ? 'page' : undefined}>
                <m.icon size={20} aria-hidden />{m.label}{mark(m.id === 'config')}
              </a>
            ))}
          </div>
        </Sheet>
      )}
      {editor && (editor.quick
        ? <QuickEditor key={editor.mode === 'edit' ? editor.item.id : `new-${editor.kind}`} request={editor} />
        : <EntryEditor key={editor.mode === 'edit' ? editor.item.id : 'new'} request={editor} />)}
      <ToastView />
    </div>
  );
}

function ToastView() {
  const { toast, undo, dismissToast } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  // Popover fica na camada superior, visível mesmo com um painel aberto.
  useEffect(() => {
    const element = ref.current;
    if (!element?.showPopover) return;
    if (element.matches(':popover-open')) element.hidePopover();
    if (toast) element.showPopover();
  }, [toast]);
  return (
    <div ref={ref} popover="manual" className={cx('toast', toast?.tone === 'error' && 'error')} role="status" aria-live="polite">
      {toast && (
        <>
          <span>{toast.text}</span>
          {toast.undo && <button onClick={undo}>Desfazer</button>}
          {!toast.undo && <button onClick={dismissToast}>OK</button>}
        </>
      )}
    </div>
  );
}
