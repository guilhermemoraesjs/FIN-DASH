import { useEffect, useRef, useState } from 'react';
import { BUILD } from '../app/build';
import { useApp } from '../app/state';
import { fullDate } from '../domain/dates';
import { CURRENT, RELEASES, type Release } from '../domain/releases';

const PARTS = [['news', 'Novas funções'], ['improvements', 'Melhorias'], ['fixes', 'Correções']] as const;

function Changes({ release }: { release: Release }) {
  return (
    <div className="release">
      <strong>{release.title}</strong>
      {PARTS.filter(([key]) => release[key].length > 0).map(([key, label]) => (
        <div key={key}>
          <h3>{label}</h3>
          <ul>{release[key].map((text) => <li key={text}>{text}</li>)}</ul>
        </div>
      ))}
    </div>
  );
}

/** Versão em uso, o que mudou nela e o histórico. Fora da produção, nada é anunciado como publicado. */
export function Releases({ focus }: { focus: boolean }) {
  const { news, markSeen } = useApp();
  const [open, setOpen] = useState(focus);
  const ref = useRef<HTMLElement>(null);
  const published = BUILD.stage === 'production';
  const date = CURRENT.date ?? BUILD.date;
  useEffect(() => {
    if (!focus) return;
    setOpen(true);
    // Depois de a troca de tela voltar ao topo.
    const timer = setTimeout(() => ref.current?.scrollIntoView({ block: 'start' }), 0);
    return () => clearTimeout(timer);
  }, [focus]);
  useEffect(() => {
    if (open && news) markSeen();
  }, [open, news, markSeen]);
  return (
    <section className="panel" ref={ref}>
      <div className="panel-head">
        <h2>{published ? 'Novidades da atualização' : 'Próxima atualização'}</h2>
        <span className={published ? 'pill info' : 'pill warn'}>{published ? `v${CURRENT.version}` : BUILD.stage === 'preview' ? 'Prévia' : 'Em desenvolvimento'}</span>
      </div>
      <p>{published
        ? <>FIN-DASH v{CURRENT.version}{date && <>, publicada em {fullDate(date)}</>}.</>
        : <>FIN-DASH v{CURRENT.version}, ainda não publicada.</>}</p>
      <button className="link expand" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Ocultar' : 'Ver o que mudou'}{news && <i className="dot" role="img" aria-label="Ainda não vista" />}
      </button>
      {open && (
        <>
          <Changes release={CURRENT} />
          {RELEASES.length > 1 ? (
            <details className="form-section">
              <summary>Versões anteriores</summary>
              {RELEASES.slice(1).map((r) => (
                <details key={r.version} className="adjust">
                  <summary><span>v{r.version}</span>{r.date && <span className="muted">{fullDate(r.date)}</span>}</summary>
                  <Changes release={r} />
                </details>
              ))}
            </details>
          ) : <p className="caption">As próximas versões vão se somar a esta no histórico.</p>}
        </>
      )}
    </section>
  );
}
