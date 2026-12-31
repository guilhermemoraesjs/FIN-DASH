import { CalendarDays, Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { cloneElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { addMonths, monthLabel, monthOf, type Month } from '../domain/dates';
import { formatMoney, formatPercent, parseMoney, toInput, type Cents } from '../domain/money';

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

export function Money({ value, className }: { value: Cents; className?: string }) {
  return <span className={cx('num', className)}>{formatMoney(value)}</span>;
}

/** `scope` diz de quem são os números da tela. */
export function PageHeader(props: { title: string; subtitle?: string; scope?: 'all' | 'gui' | 'tati'; children?: ReactNode }) {
  const { scope } = props;
  return (
    <header className="page-header">
      <div>
        <div className="title-line">
          <h1>{props.title}</h1>
          {scope && <span className="scope">{scope === 'all' ? 'Conjunto • Gui & Tati' : scope === 'gui' ? 'Só Gui' : 'Só Tati'}</span>}
        </div>
        {props.subtitle && <p className="muted">{props.subtitle}</p>}
      </div>
      {props.children && <div className="page-actions">{props.children}</div>}
    </header>
  );
}

export function MonthNav(props: { month: Month; today: string; onChange(month: Month): void }) {
  const { month, onChange } = props;
  const current = monthOf(props.today);
  return (
    <div className="month-nav">
      <button className="icon-btn" aria-label="Mês anterior" onClick={() => onChange(addMonths(month, -1))}>
        <ChevronLeft size={18} />
      </button>
      <button className="month-name" onClick={() => onChange(current)}
        title={month === current ? undefined : 'Voltar ao mês atual'} aria-live="polite">
        <CalendarDays size={18} aria-hidden />{monthLabel(month)}
      </button>
      <button className="icon-btn" aria-label="Próximo mês" onClick={() => onChange(addMonths(month, 1))}>
        <ChevronRight size={18} />
      </button>
    </div>
  );
}

export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; count?: number }[];
  onChange(value: T): void;
}) {
  const name = useId();
  return (
    <div className="segmented" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <label key={o.value} className={cx(o.value === props.value && 'on')}>
          <input type="radio" name={name} checked={o.value === props.value} onChange={() => props.onChange(o.value)} />
          <span>{o.label}{o.count !== undefined && ` (${o.count})`}</span>
        </label>
      ))}
    </div>
  );
}

/** Dá nome e estado de erro ao controle, sem misturar dica e opções no nome lido. */
export function Field(props: {
  label: string; error?: string; hint?: ReactNode; wide?: boolean;
  children: ReactElement<Record<string, unknown>>;
}) {
  const { label, error, children } = props;
  const naming = typeof children.type === 'string'
    ? { 'aria-label': label, 'aria-invalid': error ? true : undefined }
    : { label };
  return (
    <label className={cx('field', props.wide && 'wide', error && 'invalid')}>
      <span className="field-label">{label}</span>
      {cloneElement(children, naming)}
      {error ? <span className="field-error" role="alert">{error}</span>
        : props.hint ? <span className="field-hint">{props.hint}</span> : null}
    </label>
  );
}

/** Mantém o texto digitado; só informa centavos válidos (0 enquanto não for). */
export function MoneyInput(props: {
  value: Cents;
  onChange(value: Cents): void;
  label?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  const [text, setText] = useState(props.value ? toInput(props.value) : '');
  const last = useRef(props.value);
  useEffect(() => {
    if (props.value !== last.current) {
      last.current = props.value;
      setText(props.value ? toInput(props.value) : '');
    }
  }, [props.value]);
  return (
    <span className={cx('money-input', props.className)}>
      <span aria-hidden>R$</span>
      <input
        inputMode="decimal"
        placeholder="0,00"
        aria-label={props.label}
        autoFocus={props.autoFocus}
        value={text}
        onChange={(e) => {
          const next = e.target.value.replace(/[^\d.,]/g, '');
          setText(next);
          last.current = parseMoney(next) ?? 0;
          props.onChange(last.current);
        }}
        onBlur={() => {
          const cents = parseMoney(text);
          if (cents !== null) setText(cents ? toInput(cents) : '');
        }}
      />
    </span>
  );
}

export function Switch(props: { checked: boolean; onChange(value: boolean): void; label: string }) {
  return (
    <label className="switch-row">
      <span>{props.label}</span>
      <input type="checkbox" role="switch" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
    </label>
  );
}

/** Painel sobreposto: sobe da base no celular, centralizado em telas maiores. */
export function Sheet(props: { title: string; onClose(): void; children: ReactNode; footer?: ReactNode; onSubmit?(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.close();
      opener?.focus?.();
    };
  }, []);
  const body = (
    <>
      <header>
        <h2 id={titleId}>{props.title}</h2>
        <button type="button" className="icon-btn filled" aria-label="Fechar" onClick={props.onClose}><X size={16} /></button>
      </header>
      <div className="sheet-body">{props.children}</div>
      {props.footer && <footer>{props.footer}</footer>}
    </>
  );
  return (
    <dialog
      ref={ref} className="sheet" aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); props.onClose(); }}
      onMouseDown={(e) => { if (e.target === ref.current) props.onClose(); }}
    >
      {props.onSubmit
        ? <form noValidate onSubmit={(e) => { e.preventDefault(); props.onSubmit!(); }}>{body}</form>
        : <div className="sheet-inner">{body}</div>}
    </dialog>
  );
}

export function Empty(props: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{props.title}</strong>
      {props.children && <p>{props.children}</p>}
      {props.action}
    </div>
  );
}

export function Meter(props: { value: number; label: string; tone?: 'accent' | 'out' | 'warn' | 'bad' | 'good' }) {
  const ratio = Math.max(0, Math.min(1, props.value || 0));
  return (
    <div className={cx('meter', props.tone ?? 'accent')} role="meter" aria-label={props.label}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)}>
      <span style={{ width: `${ratio * 100}%` }} />
    </div>
  );
}

/** Resumo no topo de uma lista: o que falta em destaque, o previsto, o que já aconteceu e o andamento. */
export function Summary(props: { label: string; value: Cents; planned: Cents; done: Cents; doneLabel: string; status: string; pending: string | null; tone?: 'out' }) {
  const ratio = props.planned > 0 ? props.done / props.planned : 0;
  return (
    <section className="hero summary">
      <p>{props.label}</p>
      <strong className="num">{formatMoney(props.value)}</strong>
      <dl>
        <div><dt>Previsto no mês</dt><dd><Money value={props.planned} /></dd></div>
        <div><dt>{props.doneLabel}</dt><dd><Money value={props.done} /></dd><small>{formatPercent(ratio)} do total</small></div>
      </dl>
      <Meter value={ratio} label={props.doneLabel} tone={props.tone} />
      <p className="summary-foot">
        <span><i className={cx(ratio > 0 && 'on')} aria-hidden />{props.status}</span>
        {props.pending && <span className="pill">{props.pending}</span>}
      </p>
    </section>
  );
}

/** Título de um grupo de linhas, com a quantidade e o total. */
export function GroupHead(props: { title: string; count: number; unit: readonly [string, string]; total: Cents }) {
  return (
    <div className="panel-head">
      <h2>{props.title}</h2>
      <span className="group-total">{props.count} {props.unit[props.count === 1 ? 0 : 1]} • <Money value={props.total} /></span>
    </div>
  );
}

export function CheckButton(props: { checked: boolean; label: string; onClick(): void; disabled?: boolean }) {
  return (
    <button className={cx('check', props.checked && 'on')} aria-pressed={props.checked} aria-label={props.label}
      title={props.label} disabled={props.disabled} onClick={props.onClick}>
      <span><Check size={14} /></span>
    </button>
  );
}

export function PersonBadge({ id }: { id: 'gui' | 'tati' }) {
  return <span className={`person ${id}`}><i aria-hidden />{id === 'gui' ? 'Gui' : 'Tati'}</span>;
}
