// Sem outros imports: scripts/versao.mjs lê este arquivo direto pelo Node.
import data from './releases.json' with { type: 'json' };

export interface Release {
  /** "1.0", "1.1", "2.0". */
  version: string;
  /** Dia em que entrou em produção. null enquanto não foi publicada; na mais recente, a data vem da própria publicação. */
  date: string | null;
  title: string;
  news: string[];
  improvements: string[];
  fixes: string[];
}

/** Da mais recente para a mais antiga. Versões publicadas nunca saem daqui. */
export const RELEASES: readonly Release[] = data;
export const CURRENT = RELEASES[0];

export type Stage = 'production' | 'preview' | 'development';
/** Definido na compilação pela Vercel, nunca pelo aparelho. */
export interface Build {
  stage: Stage;
  /** Dia em que a versão chegou à main; só em produção. */
  date: string | null;
}

/** Positivo se `a` é mais nova. 1.10 vem depois de 1.9. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1];
}
export const isVersion = (v: unknown): v is string => typeof v === 'string' && /^\d+\.\d+$/.test(v);

/** Só anuncia o que está em produção e a pessoa ainda não abriu neste aparelho. */
export const hasNews = (stage: Stage, current: string, seen: string | null): boolean =>
  stage === 'production' && (!isVersion(seen) || compareVersions(current, seen) > 0);

/** Versão publicada mais nova que a que está aberta, segundo o arquivo que acompanha a publicação. */
export function newerVersion(stage: Stage, current: string, published: unknown): string | null {
  const { stage: from, version } = (published ?? {}) as { stage?: unknown; version?: unknown };
  return stage === 'production' && from === 'production' && isVersion(version) && compareVersions(version, current) > 0
    ? version : null;
}

/** O que impede uma lista de versões de ser publicada. */
export function releaseProblems(list: readonly Release[]): string[] {
  const problems: string[] = [];
  if (!list.length) return ['A lista de versões está vazia.'];
  list.forEach((r, i) => {
    const say = (text: string) => problems.push(`v${r.version}: ${text}`);
    if (!isVersion(r.version)) return say('use o formato 1.0');
    const older = list[i + 1];
    if (older && isVersion(older.version) && compareVersions(r.version, older.version) <= 0) say(`precisa ser maior que a v${older.version}`);
    if (!r.title.trim()) say('sem título');
    const items = [...r.news, ...r.improvements, ...r.fixes];
    if (!items.length) say('sem nenhuma mudança descrita');
    if (items.some((t) => !t.trim())) say('há uma mudança em branco');
    if (r.date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) say('data inválida');
  });
  return problems;
}

/** Compara com a lista já publicada: histórico permanente e número novo quando o app muda. */
export function publishingProblems(published: readonly Release[], next: readonly Release[], appChanged: boolean): string[] {
  const problems = releaseProblems(next);
  // Em desenvolvimento a anterior pode ainda não estar no ar; para publicar, não.
  for (const r of next.slice(1)) if (r.date === null) problems.push(`v${r.version}: falta a data em que foi publicada. Rode: npm run versao -- datar`);
  const text = ({ date: _date, ...r }: Release) => JSON.stringify(r);
  for (const old of published) {
    const kept = next.find((r) => r.version === old.version);
    if (!kept) problems.push(`v${old.version} sumiu do histórico.`);
    else if (text(kept) !== text(old)) problems.push(`v${old.version} já foi publicada e teve o texto alterado. Registre em uma versão nova.`);
  }
  if (appChanged && published.length && next[0]?.version === published[0].version) {
    problems.push(`O app mudou, mas a versão continua v${published[0].version}. Rode: npm run versao -- nova`);
  }
  return problems;
}
