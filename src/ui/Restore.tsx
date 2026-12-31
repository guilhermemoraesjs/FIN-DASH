import { useState } from 'react';
import { useApp } from '../app/state';
import type { RestorePlan } from '../data/restore';
import type { RestoreOutcome } from '../data/store';
import { Sheet } from './kit';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function describeOutcome(outcome: RestoreOutcome): { text: string; tone: 'ok' | 'error' } {
  if (outcome.result === 'done') return { text: 'Backup restaurado por completo', tone: 'ok' };
  if (outcome.result === 'stopped') {
    return { text: `${outcome.reason} A restauração parou no meio. Veja o aviso no topo da tela.`, tone: 'error' };
  }
  const kept = outcome.kept ? ` ${count(outcome.kept, 'registro mudou', 'registros mudaram')} depois e ficou como está.` : '';
  return { text: `${outcome.reason} A restauração foi desfeita e os dados voltaram ao que eram.${kept}`, tone: 'error' };
}

export function Restore({ plan, onBackup, onClose }: { plan: RestorePlan; onBackup(): void; onClose(): void }) {
  const { store, status, notify } = useApp();
  const [busy, setBusy] = useState(false);
  const progress = status.restore;
  // Mesmo sem nada a gravar, terminar aqui encerra uma restauração que parou em outro aparelho.
  const nothing = plan.parts.length === 0 && progress?.step !== 'elsewhere';
  const start = async () => {
    setBusy(true);
    try {
      const { text, tone } = describeOutcome(await store.restore(plan));
      notify(text, tone);
    } catch (error) {
      notify(`Nada foi restaurado. ${(error as Error).message}`, 'error');
    }
    onClose();
  };
  return (
    <Sheet title={nothing ? 'Nada a restaurar' : 'Restaurar backup?'} onClose={() => { if (!busy) onClose(); }}
      footer={nothing ? <button className="btn primary grow" onClick={onClose}>Entendi</button> : (
        <button className="btn primary grow" disabled={busy} onClick={() => void start()}>
          {busy ? 'Restaurando' : `Restaurar ${count(plan.parts.length, 'registro', 'registros')}`}
        </button>
      )}>
      {nothing ? <p>O arquivo está íntegro e tudo que há nele já está igual no app.</p> : (
        <>
          <p>O arquivo foi conferido por inteiro e está íntegro.</p>
          <dl className="facts">
            <div><dt>Voltam ao app</dt><dd>{plan.created}</dd></div>
            <div><dt>Serão substituídos pela versão do arquivo</dt><dd>{plan.updated}</dd></div>
            <div><dt>Já estão iguais</dt><dd>{plan.unchanged}</dd></div>
            <div><dt>Só existem no app e não mudam</dt><dd>{plan.untouched}</dd></div>
          </dl>
          <p className="note">Se algo falhar, o que já tiver sido gravado é desfeito. Não feche o app até terminar.</p>
          {busy && progress && progress.total > 1
            ? <p role="status">{progress.mode === 'undo' ? 'Desfazendo' : 'Parte'} {Math.min(progress.done + 1, progress.total)} de {progress.total}</p>
            : <button className="link" disabled={busy} onClick={onBackup}>Baixar uma cópia do estado atual antes</button>}
        </>
      )}
    </Sheet>
  );
}
