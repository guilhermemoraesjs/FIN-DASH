import { createLocalStore } from '../data/localStore';
import { App } from './App';
import { AppProvider } from './state';

const store = createLocalStore();

/** Execução sem Firebase, com os dados só neste navegador. */
export default function LocalRoot() {
  return <AppProvider store={store} me="gui" loading={null}><App /></AppProvider>;
}
