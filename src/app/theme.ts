export type Theme = 'auto' | 'light' | 'dark';
const KEY = 'fin-dash:aparencia';
/** Escolha feita antes de o escuro ser o padrão. Só vale se a pessoa tinha pedido o tema claro. */
const OLD_KEY = 'fin-dash:theme';
const system = matchMedia('(prefers-color-scheme: light)');

/** O escuro é a identidade do app; claro e automático continuam disponíveis. */
export function readTheme(): Theme {
  const saved = localStorage.getItem(KEY) ?? (localStorage.getItem(OLD_KEY) === 'light' ? 'light' : null);
  return saved === 'light' || saved === 'auto' ? saved : 'dark';
}

function paint() {
  const theme = readTheme();
  const shown = theme === 'auto' ? (system.matches ? 'light' : 'dark') : theme;
  document.documentElement.dataset.theme = shown;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', shown === 'light' ? '#f4f4f5' : '#09090b');
}

export function applyTheme(theme: Theme) {
  localStorage.setItem(KEY, theme);
  paint();
}

export function watchTheme() {
  paint();
  system.addEventListener('change', paint);
}
