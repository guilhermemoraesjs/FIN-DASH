import '@fontsource-variable/inter/wght.css';
import './styles/tokens.css';
import './styles/app.css';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { watchTheme } from './app/theme';
import { Splash } from './ui/Logo';

watchTheme();

const Root = import.meta.env.VITE_STORE === 'local'
  ? lazy(() => import('./app/LocalRoot'))
  : lazy(() => import('./app/Gate').then((m) => ({ default: m.Gate })));

createRoot(document.getElementById('root')!).render(
  <StrictMode><Suspense fallback={<Splash />}><Root /></Suspense></StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/service-worker.js');
}
