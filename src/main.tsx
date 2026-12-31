import '@fontsource-variable/inter/wght.css';
import './styles.css';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { applyTheme, readTheme } from './app/theme';

applyTheme(readTheme());

const Root = import.meta.env.VITE_STORE === 'local'
  ? lazy(() => import('./app/LocalRoot'))
  : lazy(() => import('./app/Gate').then((m) => ({ default: m.Gate })));

createRoot(document.getElementById('root')!).render(
  <StrictMode><Suspense fallback={null}><Root /></Suspense></StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/service-worker.js');
}
