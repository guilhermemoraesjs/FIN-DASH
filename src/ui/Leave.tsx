import { useApp } from '../app/state';
import { exportOldCopy, hasOldCopy } from '../data/leftovers';
import { download } from './download';
import { Sheet } from './kit';

/** Sair apaga tudo deste aparelho; antes, mostra o que ainda não chegou à nuvem. */
export function Leave({ onLeave, onClose }: { onLeave(): void; onClose(): void }) {
  const { status } = useApp();
  const { pending, restore } = status;
  const blocked = restore !== null && restore.step !== 'elsewhere';
  return (
    <Sheet title="Sair deste aparelho?" onClose={onClose}
      footer={<>
        <button className="btn text" onClick={onClose}>Continuar conectado</button>
        <button className={pending ? 'btn danger grow' : 'btn primary grow'} disabled={blocked} onClick={onLeave}>
          {pending ? 'Sair e perder' : 'Sair'}
        </button>
      </>}>
      <p>Os dados financeiros guardados neste aparelho serão apagados. Na nuvem, tudo continua.</p>
      {pending > 0 && (
        <p className="note bad" role="alert">
          {pending === 1 ? 'Uma alteração ainda não foi enviada e será perdida.' : `${pending} alterações ainda não foram enviadas e serão perdidas.`}
          {' '}Para não perder, espere a conexão ou resolva os avisos no topo da tela.
        </p>
      )}
      {blocked && <p className="note bad" role="alert">Uma restauração não terminou. Conclua ou desfaça antes de sair.</p>}
      {hasOldCopy() && (
        <div className="note">
          Este aparelho também tem uma cópia do app antigo, que será apagada.{' '}
          <button className="link" onClick={() => download('fin-dash-antigo.json', exportOldCopy(), 'application/json')}>Baixar antes</button>
        </div>
      )}
    </Sheet>
  );
}
