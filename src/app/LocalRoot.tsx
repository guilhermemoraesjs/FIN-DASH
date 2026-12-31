import { createLocalRemote } from '../data/localStore';
import { SyncStore } from '../data/sync';
import { createMemoryVault } from '../data/vault';
import { today } from '../domain/dates';
import { App } from './App';
import { AppProvider } from './state';

const vault = createMemoryVault();
await vault.open('local', 'gui');
const store = new SyncStore({ remote: createLocalRemote(), vault: { ...vault, durable: true }, me: 'gui', today });

/** Execução sem Firebase, com os dados só neste navegador. */
export default function LocalRoot() {
  return <AppProvider store={store} me="gui" loading={null}><App /></AppProvider>;
}
