// npm run versao -- nova 1.1 "Título"      abre o registro da próxima versão
// npm run versao -- datar                 completa a data da versão anterior, depois que ela for publicada
// npm run versao -- verificar origin/main   falha se o app mudou sem versão nova ou se o histórico foi alterado
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { compareVersions, isVersion, publishingProblems } from '../src/domain/releases.ts';

const FILE = 'src/domain/releases.json';
const APP = ['src', 'public', 'index.html'];
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const attempt = (run) => { try { return run(); } catch { return null; } };
const read = () => JSON.parse(readFileSync(FILE, 'utf8'));
const fail = (lines) => { console.error(lines.join('\n')); process.exit(1); };
/** Uma versão recebe o dia em que chegou à main, que é o da publicação. */
const date = (release) => {
  const published = attempt(() => JSON.parse(git('show', `origin/main:${FILE}`)))?.[0]?.version === release.version;
  if (published) release.date ??= attempt(() => git('log', '--first-parent', '-m', '-1', '--format=%cs', 'origin/main', '--', FILE)) || null;
  return release.date;
};
const [command, first, title] = process.argv.slice(2);

if (command === 'nova') {
  const list = read();
  if (!isVersion(first) || !title) fail(['Uso: npm run versao -- nova 1.1 "Título"']);
  if (compareVersions(first, list[0].version) <= 0) fail([`A versão atual já é a v${list[0].version}.`]);
  if (!date(list[0])) console.log(`A v${list[0].version} ainda não foi publicada. Antes de publicar a v${first}, rode: npm run versao -- datar`);
  list.unshift({ version: first, date: null, title, news: [], improvements: [], fixes: [] });
  writeFileSync(FILE, `${JSON.stringify(list, null, 2)}\n`);
  for (const name of ['package.json', 'package-lock.json']) {
    const json = JSON.parse(readFileSync(name, 'utf8'));
    json.version = `${first}.0`;
    if (json.packages) json.packages[''].version = json.version;
    writeFileSync(name, `${JSON.stringify(json, null, 2)}\n`);
  }
  console.log(`v${first} criada. Descreva em ${FILE} só o que realmente mudou.`);
} else if (command === 'datar') {
  const list = read();
  const missing = list.slice(1).filter((r) => !date(r));
  if (missing.length) fail(missing.map((r) => `A v${r.version} ainda não está na main.`));
  writeFileSync(FILE, `${JSON.stringify(list, null, 2)}\n`);
  console.log('Datas completas.');
} else if (command === 'verificar') {
  const base = first || 'origin/main';
  if (attempt(() => git('rev-parse', '--verify', `${base}^{commit}`)) === null) fail([`Não encontrei ${base}.`]);
  const before = attempt(() => git('show', `${base}:${FILE}`));
  const changed = git('diff', '--name-only', base, '--', ...APP).split('\n').some((f) => f && f !== FILE);
  const list = read();
  const problems = publishingProblems(before ? JSON.parse(before) : [], list, changed);
  if (problems.length) fail(problems);
  console.log(`v${list[0].version} pronta para publicar.`);
} else fail(['Comandos: nova, datar, verificar']);
