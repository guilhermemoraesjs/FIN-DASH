import { describe, expect, it } from 'vitest';
import { exportBackup, exportCsv, parseBackup } from '../src/domain/backup';
import { createEntry } from '../src/domain/commands';
import { COLLECTIONS } from '../src/domain/types';
import { expense, fullDatabase, Sim } from './helpers';

it('backup devolve exatamente o que foi exportado, com todos os tipos de registro', () => {
  const db = fullDatabase();
  expect(COLLECTIONS.filter((c) => db[c].length === 0)).toEqual([]);
  expect(parseBackup(exportBackup(db))).toEqual(db);
});

describe('recusa o arquivo inteiro', () => {
  const broken = (change: (data: any, file: any) => void) => {
    const file = JSON.parse(exportBackup(fullDatabase()));
    change(file.data, file);
    return () => parseBackup(JSON.stringify(file));
  };
  const cases: Record<string, (data: any, file: any) => void> = {
    'versão mais nova': (_, f) => { f.version = 99; },
    'outro app': (_, f) => { f.app = 'x'; },
    'coleção faltando': (d) => { delete d.payments; },
    'coleção desconhecida': (d) => { d.outra = []; },
    'registro nulo': (d) => { d.entries[0] = null; },
    'pessoa inexistente': (d) => { d.entries[0].person = 'x'; },
    'valor quebrado': (d) => { d.entries[0].amount = 1.5; },
    'valor como texto': (d) => { d.entries[0].amount = '100'; },
    'data inexistente': (d) => { d.entries[0].date = '2026-02-30'; },
    'ano absurdo': (d) => { d.entries[0].date = '2206-07-10'; },
    'sem descrição': (d) => { delete d.entries[0].description; },
    'campo desconhecido': (d) => { d.entries[0].extra = 1; },
    'fechamento no dia 99': (d) => { d.cards[0].closingDay = 99; },
    'cartão sem limite': (d) => { d.cards[0].limit = 0; },
    'histórico do cartão quebrado': (d) => { d.cards[0].past[0].dueDay = 0; },
    'meta incompleta': (d) => { d.goals[0] = { id: 'g' }; },
    'id repetido': (d) => { d.entries.push(d.entries[0]); },
    'cartão inexistente': (d) => { d.payments[0].cardId = 'nada'; },
    'cartão inexistente na repetição': (d) => { d.series.find((s: any) => s.revisions[0].cardId).revisions[0].cardId = 'nada'; },
    'conta inexistente': (d) => { d.payments[0].accountId = 'nada'; },
    'categoria inexistente': (d) => { d.entries[0].categoryId = 'nada'; },
    'categoria de outro tipo': (d) => { d.entries[0].categoryId = 'exp-lazer'; },
    'tipo de categoria trocado': (d) => { d.categories[0].kind = 'income'; },
    'meta inexistente': (d) => { d.contributions[0].goalId = 'nada'; },
    'repetição inexistente': (d) => { d.series = d.series.filter((s: any) => s.mode === 'installments'); },
    'item de compra sem nome': (d) => { d.purchases[0].name = ''; },
    'item comprado sem data': (d) => { d.purchases[1].boughtOn = null; },
    'intervalo inválido': (d) => { d.series[0].intervalMonths = 0.5; },
    'reajustes fora de ordem': (d) => { d.series.find((s: any) => s.revisions.length > 1).revisions.reverse(); },
    'compra no cartão marcada como paga': (d) => {
      Object.assign(d.entries[0], { kind: 'expense', nature: 'fixed', method: 'credit', cardId: 'nu', accountId: null, invoiceMonth: '2026-07' });
    },
  };
  it.each(Object.entries(cases))('%s', (_name, change) => expect(broken(change)).toThrow());
  it('texto que não é backup', () => {
    for (const text of ['x', '{}', 'null', '[]']) expect(() => parseBackup(text)).toThrow();
  });
  it('e diz qual registro está errado', () => {
    expect(broken((d) => { d.payments[0].cardId = 'nada'; })).toThrow(/nada foi restaurado.*cartão não existe/);
  });
});

it('CSV escapa aspas e neutraliza fórmulas', () => {
  const sim = new Sim().run((l) => createEntry(expense({ description: '=HYPERLINK("x");1' }), l));
  expect(exportCsv(sim.ledger, ['2026-07'])).toContain(`"'=HYPERLINK(""x"");1"`);
});
