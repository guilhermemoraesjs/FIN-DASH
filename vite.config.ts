import { execFileSync } from 'node:child_process';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import releases from './src/domain/releases.json' with { type: 'json' };
import type { Build, Stage } from './src/domain/releases';

/** A Vercel diz onde o código vai rodar. Fora dela, é sempre desenvolvimento. */
const vercel = process.env.VERCEL_ENV;
const stage: Stage = vercel === 'production' || vercel === 'preview' ? vercel : 'development';

/** Dia em que o registro da versão chegou à main. Publicações sem versão nova não mudam a data. */
function publishedOn(): string {
  let date = '';
  try {
    date = execFileSync('git', ['log', '--first-parent', '-m', '-1', '--format=%cI', '--', 'src/domain/releases.json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { /* Sem o repositório por perto. */ }
  // Sem data no histórico, vale o dia da compilação.
  const when = date ? new Date(date) : new Date();
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(when);
}
const build: Build = { stage, date: stage === 'production' ? publishedOn() : null };

export default defineConfig({
  define: { __BUILD__: JSON.stringify(build) },
  plugins: [react(), {
    // Consultado por quem está com o app aberto, para saber que há outra versão no ar.
    name: 'version-file',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: releases[0].version, stage }) });
    },
  }],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 800,
  },
});
