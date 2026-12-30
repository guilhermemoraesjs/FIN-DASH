import { expect, it } from 'vitest';
import { exportBackup, exportCsv, parseBackup, restoreOps } from '../src/domain/backup';
import { createEntry } from '../src/domain/commands';
import { applyOps } from '../src/data/store';
import { emptyDatabase } from '../src/domain/types';
import { expense, Sim } from './helpers';

it('backup restaura exatamente o que foi exportado', () => {
  const sim = new Sim().run((l) => createEntry(expense({ repeat: 'installments' }), l)).run((l) => createEntry(expense(), l));
  const restored = applyOps(emptyDatabase(), restoreOps(parseBackup(exportBackup(sim.db))));
  expect(restored).toEqual(sim.db);
});

it('recusa arquivos estranhos, adulterados ou mais novos', () => {
  const good = JSON.parse(exportBackup(new Sim().run((l) => createEntry(expense(), l)).db));
  expect(() => parseBackup('x')).toThrow();
  expect(() => parseBackup('{}')).toThrow();
  expect(() => parseBackup(JSON.stringify({ ...good, version: 99 }))).toThrow(/mais nova/);
  good.data.entries[0].amount = 1.5;
  expect(() => parseBackup(JSON.stringify(good))).toThrow();
});

it('CSV escapa aspas e neutraliza fórmulas', () => {
  const sim = new Sim().run((l) => createEntry(expense({ description: '=HYPERLINK("x");1' }), l));
  expect(exportCsv(sim.ledger, ['2026-07'])).toContain(`"'=HYPERLINK(""x"");1"`);
});
