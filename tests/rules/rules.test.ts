import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection, collectionGroup, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc, writeBatch, type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RAW_COLLECTIONS, toRaw, type RawDoc, type RawWrite } from '../../src/data/docs';
import { packLots, planRestore } from '../../src/data/restore';
import { createEntry, deleteEntry, draftFrom, setSettled, updateEntry } from '../../src/domain/commands';
import { DEFAULT_CATEGORIES } from '../../src/domain/seed';
import { emptyDatabase } from '../../src/domain/types';
import { expense, fullDatabase, income, Sim } from '../helpers';

let env: RulesTestEnvironment;
const HOUSE = 'households/gui-tati';
const cast = (context: { firestore(): unknown }) => context.firestore() as Firestore;
const as = (email: string, token: Record<string, unknown> = { email, email_verified: true }) => cast(env.authenticatedContext(email, token as never));
const gui = () => as('gui@example.com');

/** Todos os documentos que o app grava, como ele grava. */
const parts = planRestore(emptyDatabase(), fullDatabase()).parts;
const raw: RawWrite[] = parts.flatMap((p) => toRaw(p.collection, p.id, p.after, null));
const sample = (name: string, match: (d: RawDoc) => boolean = () => true) => raw.find((w) => w.collection === name && match(w.doc!))!.doc!;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-regras', firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = cast(context);
    await setDoc(doc(db, 'members/gui@example.com'), { person: 'gui' });
    await setDoc(doc(db, 'members/tati@example.com'), { person: 'tati' });
    await setDoc(doc(db, 'members/visita@example.com'), { person: 'outro' });
    await setDoc(doc(db, 'findash/dados_compartilhados'), { cards: [] });
    await setDoc(doc(db, `${HOUSE}/control/restore`), { id: 'restore', by: 'gui', startedAt: 'x' });
    for (const w of raw) await setDoc(doc(db, `${HOUSE}/${w.collection}/${w.id}`), w.doc!);
  });
});
afterAll(() => env.cleanup());

describe('quem não é membro', () => {
  const people: Record<string, () => Firestore> = {
    'sem login': () => cast(env.unauthenticatedContext()),
    'conta fora da lista': () => as('outro@example.com'),
    'e-mail da Tati sem verificação': () => as('tati@example.com', { email: 'tati@example.com', email_verified: false }),
    'token sem informação de verificação': () => as('tati@example.com', { email: 'tati@example.com' }),
    'token sem e-mail': () => as('x', { email_verified: true }),
    'e-mail parecido': () => as('gui+1@example.com'),
    'na lista, mas com pessoa inválida': () => as('visita@example.com'),
  };
  it.each(Object.entries(people))('%s: não lê, cria, altera nem apaga nada', async (_name, open) => {
    const db = open();
    const targets = [...RAW_COLLECTIONS.map((c) => [`${HOUSE}/${c}`, sample(c).id]), [`${HOUSE}/control`, 'restore'], ['findash', 'dados_compartilhados']];
    await Promise.all(targets.flatMap(([path, id]) => {
      const name = path.split('/').at(-1)!;
      const body = name === 'findash' ? { a: 1 } : name === 'control' ? { id, by: 'gui', startedAt: 'x' } : sample(name);
      return [
        assertFails(getDoc(doc(db, path, id))), assertFails(getDocs(collection(db, path))),
        assertFails(setDoc(doc(db, path, 'novo'), { ...body, id: 'novo' })), assertFails(setDoc(doc(db, path, id), body)),
        assertFails(updateDoc(doc(db, path, id), { name: 'x' })), assertFails(deleteDoc(doc(db, path, id))),
      ];
    }));
    await assertFails(getDocs(collectionGroup(db, 'entries')));
    await assertFails(getDocs(collection(db, 'members')));
    await assertFails(setDoc(doc(db, 'members/outro@example.com'), { person: 'gui' }));
  });
});

it('membro não mexe na lista de acesso, no banco antigo nem fora da casa', async () => {
  const db = gui();
  await assertSucceeds(getDoc(doc(db, 'members/gui@example.com')));
  await assertFails(getDoc(doc(db, 'members/tati@example.com')));
  await assertFails(getDocs(collection(db, 'members')));
  await assertFails(setDoc(doc(db, 'members/gui@example.com'), { person: 'tati' }));
  await assertFails(deleteDoc(doc(db, 'members/tati@example.com')));
  await assertFails(getDoc(doc(db, 'findash/dados_compartilhados')));
  await assertFails(setDoc(doc(db, 'findash/dados_compartilhados'), {}));
  for (const path of ['households/outra/accounts/x', `${HOUSE}/qualquer/x`, `${HOUSE}/accounts/x/sub/x`, `${HOUSE}/control/outro`]) {
    await assertFails(setDoc(doc(db, path), { ...sample('accounts'), id: 'x' }));
  }
});

it('perder o cadastro corta o acesso na hora', async () => {
  const member = (data: object | null) => env.withSecurityRulesDisabled(async (c) => {
    const ref = doc(cast(c), 'members/temp@example.com');
    await (data ? setDoc(ref, data) : deleteDoc(ref));
  });
  await member({ person: 'tati' });
  await assertSucceeds(getDocs(collection(as('temp@example.com'), `${HOUSE}/entries`)));
  await member(null);
  await assertFails(getDocs(collection(as('temp@example.com'), `${HOUSE}/entries`)));
});

it('aceita tudo que o app grava, nos lotes em que ele grava', async () => {
  const extra = new Sim('2026-07-10', { accounts: fullDatabase().accounts.map((a) => ({ ...a, active: true })) });
  const many = Array.from({ length: 900 }, () => createEntry(expense({ accountId: 'c' }), extra.ledger)[0]);
  const all = fullDatabase();
  many.forEach((op) => { if (op.type === 'set' && op.collection === 'entries') all.entries.push(op.doc); });
  await env.withSecurityRulesDisabled(async (c) => {
    for (const w of raw) await deleteDoc(doc(cast(c), `${HOUSE}/${w.collection}/${w.id}`));
  });
  const lots = packLots(planRestore(emptyDatabase(), all).parts);
  expect(lots.length).toBeGreaterThan(2);
  const db = as('tati@example.com');
  for (const lot of lots) {
    const batch = writeBatch(db);
    for (const p of lot) for (const w of toRaw(p.collection, p.id, p.after, null)) batch.set(doc(db, `${HOUSE}/${w.collection}/${w.id}`), w.doc!);
    await assertSucceeds(batch.commit());
  }
  expect((await getDocs(collection(db, `${HOUSE}/entries`))).size).toBe(all.entries.length);
});

it('nada do que o app consegue criar é recusado pelas regras', async () => {
  let seed = 5;
  const pick = <T,>(...options: T[]): T => { seed = (seed * 1103515245 + 12345) % 2147483648; return options[Math.floor(seed / 65536) % options.length]; };
  const { cards, goals, categories, ...full } = fullDatabase();
  const accounts = full.accounts.map((a) => ({ ...a, active: true }));
  const sim = new Sim('2026-07-10', { cards, accounts, goals, categories });
  for (let i = 0; i < 160; i++) {
    const month = pick('2026-06', '2026-07', '2026-08', '2026-12', '2027-02');
    const found = [...sim.ledger.incomes(month), ...sim.ledger.expenses(month)];
    const o = found.length ? pick(...found) : null;
    const patch = pick<object>(
      { method: 'credit', cardId: 'nu' }, { accountId: 'c' }, { method: 'pix', accountId: 'c' }, { amount: pick(1, 33333, 10_000_000_000) },
      { date: pick('2026-07-31', '2028-02-29', '2026-12-31') }, { notes: 'linha 1\nlinha 2 😀' }, { person: 'tati', tag: 'Férias' },
    );
    try {
      if (i % 4 === 0 || !o) {
        const repeat = pick<object>({}, { repeat: 'recurring' }, { repeat: 'installments', installments: pick(2, 7, 48) }, { repeat: 'recurring', endMonth: '2027-01' });
        sim.run((l) => createEntry(pick(expense, income)({ ...repeat, ...patch }), l));
      } else if (i % 4 === 1) sim.run(() => setSettled(o, !o.settled, '2026-07-10'));
      else if (i % 9 === 2) sim.run((l) => deleteEntry(o, pick('one', 'following', 'all'), l));
      else sim.run((l) => updateEntry(o, { ...draftFrom(o), ...patch }, pick('one', 'following', 'all'), l));
    } catch (error) {
      if (error instanceof TypeError) throw error; // recusado pelo próprio app: nada a gravar
    }
  }
  expect(Math.min(sim.db.entries.length, sim.db.series.length)).toBeGreaterThan(10);
  const db = gui();
  for (const p of planRestore({ ...emptyDatabase(), cards, accounts, goals, categories }, sim.db).parts) {
    const batch = writeBatch(db);
    for (const w of toRaw(p.collection, p.id, p.after, null)) batch.set(doc(db, `${HOUSE}/${w.collection}/${w.id}`), w.doc!);
    await batch.commit().catch(() => { throw new Error(`recusado: ${JSON.stringify(p.after)}`); });
  }
});

it('documentos do formato anterior continuam aceitos, e os campos novos também', async () => {
  const save = (name: string, body: RawDoc) => setDoc(doc(gui(), `${HOUSE}/${name}/${body.id}`), body);
  const { need: _need, ...old } = sample('entries', (d) => d.need === 'other');
  await assertSucceeds(save('entries', { ...old, id: 'antigo' }));
  await assertSucceeds(save('entries', { ...old, id: 'antigo', need: 'essential' }));
  const own = sample('categories', (d) => d.kind === 'income');
  await assertSucceeds(save('categories', own));
  await assertSucceeds(save('entries', { ...sample('entries', (d) => d.costs !== undefined), id: 'livre', categoryId: own.id }));
  await assertSucceeds(save('entries', { ...sample('entries', (d) => d.fuel !== undefined), id: 'dia' }));
  await assertSucceeds(save('entries', { ...sample('entries', (d) => d.liters !== undefined), id: 'tanque' }));
  const plan = sample('plans');
  await assertSucceeds(save('plans', { ...plan, split: 'value', uber: 60000, shifts: 30000, shiftValue: null }));
  await assertSucceeds(deleteDoc(doc(gui(), `${HOUSE}/plans/${plan.id}`)));
});

it('repetição com muitos reajustes continua válida', async () => {
  const db = gui();
  const s = { ...fullDatabase().series.find((x) => x.mode === 'recurring')!, id: 'longa' };
  s.revisions = Array.from({ length: 60 }, (_, i) => ({ ...s.revisions[0], from: i }));
  const batch = writeBatch(db);
  for (const w of toRaw('series', 'longa', s, null)) batch.set(doc(db, `${HOUSE}/${w.collection}/${w.id}`), w.doc!);
  await assertSucceeds(batch.commit());
});

describe('dados inválidos são recusados', () => {
  const save = (name: string, body: RawDoc) => setDoc(doc(gui(), `${HOUSE}/${name}/${body.id}`), body);
  const plain = () => sample('entries', (d) => d.seriesId === null);
  const onCard = { kind: 'expense', nature: 'fixed', method: 'credit', cardId: 'nu', accountId: null, invoiceMonth: '2026-07', settled: false, settledOn: null };
  const cases: [string, () => RawDoc, Record<string, object>][] = [
    ['entries', plain, {
      'valor quebrado': { amount: 10.5 }, 'valor negativo': { amount: -1 }, 'valor zero': { amount: 0 },
      'valor alto demais': { amount: 10_000_000_001 }, 'valor em texto': { amount: '10' },
      '31 de fevereiro': { date: '2026-02-31' }, '29/02 em ano comum': { date: '2026-02-29' }, '31 de abril': { date: '2026-04-31' },
      'dia zero': { date: '2026-07-00' }, 'mês 13': { date: '2026-13-01' }, 'ano 2206': { date: '2206-07-10' }, 'data brasileira': { date: '10/07/2026' },
      'recebido em data inexistente': { settledOn: '2026-06-31' }, 'recebido sem data': { settledOn: null },
      'sem descrição': { description: '' }, 'descrição em branco': { description: '   ' }, 'descrição enorme': { description: 'x'.repeat(101) },
      'pessoa estranha': { person: 'x' }, 'categoria inexistente': { categoryId: 'nada' }, 'categoria com nome parecido': { categoryId: 'inc-extraa' },
      'categoria de despesa em uma entrada': { categoryId: 'exp-lazer' }, 'categoria própria de outro tipo': { categoryId: 'k' }, 'categoria com caminho': { categoryId: 'a/b' },
      'categoria vazia': { categoryId: null }, 'conta inexistente': { accountId: 'nada' }, 'conta com caminho': { accountId: 'a/b' },
      'cartão inexistente': { ...onCard, cardId: 'nada' }, 'compra no cartão paga sozinha': { ...onCard, settled: true, settledOn: '2026-07-10' },
      'cartão sem fatura': { ...onCard, invoiceMonth: null }, 'cartão sem ser crédito': { cardId: 'nu' },
      'classificação em uma entrada': { need: 'essential' }, 'custo zero': { costs: 0 }, 'custo em texto': { costs: '10' },
      'custo em uma despesa': { ...onCard, method: 'pix', cardId: null, invoiceMonth: null, categoryId: 'exp-lazer', costs: 100 },
      'gasolina zero': { categoryId: 'inc-uber', fuel: 0 }, 'gasolina quebrada': { categoryId: 'inc-uber', fuel: 1.5 }, 'gasolina fora do Uber': { fuel: 100 },
      'gasolina do dia em uma despesa': { ...onCard, categoryId: 'exp-gasolina', fuel: 100 },
      'litros zero': { ...onCard, categoryId: 'exp-gasolina', liters: 0 }, 'litros em texto': { ...onCard, categoryId: 'exp-gasolina', liters: '30' },
      'litros demais': { ...onCard, categoryId: 'exp-gasolina', liters: 1000001 }, 'litros fora da gasolina': { ...onCard, categoryId: 'exp-lazer', liters: 1000 },
      'litros em uma entrada': { categoryId: 'inc-uber', liters: 1000 },
      'classificação estranha': { ...onCard, categoryId: 'exp-lazer', need: 'x' },
      'campo desconhecido': { extra: 1 }, 'apagado e recebido': { skipped: true }, 'mês de repetição com id trocado': { seriesId: 's', index: 1 },
    }],
    ['revisions', () => sample('revisions', (d) => d.cardId !== null), {
      'valor negativo': { amount: -5 }, 'cartão inexistente': { cardId: 'nada' }, 'categoria inexistente': { categoryId: 'nada' }, 'categoria de entrada': { categoryId: 'inc-extra' }, 'dia 32': { day: 32 }, 'sem fatura': { invoiceMonth: null },
    }],
    ['series', () => sample('series', (d) => d.mode === 'installments'), {
      'intervalo quebrado': { intervalMonths: 0.5 }, 'uma parcela': { installments: 1 }, 'sem revisões': { froms: [] }, 'mês inválido': { startMonth: '2026-13' },
    }],
    ['cards', () => sample('cards'), {
      'dia 99': { closingDay: 99 }, 'sem limite': { limit: 0 }, 'fechamento igual ao vencimento': { closingDay: 27 }, 'sem nome': { name: '' },
      'histórico inválido': { past: [{ until: '2026-07', closingDay: 0, dueDay: 5 }] },
    }],
    ['accounts', () => sample('accounts'), { 'tipo estranho': { type: 'x' }, 'sem nome': { name: '' }, 'ativa em texto': { active: 'sim' } }],
    ['categories', () => sample('categories'), { 'sem nome': { name: ' ' }, 'tipo estranho': { kind: 'x' }, 'troca de tipo': { kind: 'income' }, 'renda extra em despesa': { kind: 'expense', extra: true } }],
    ['payments', () => sample('payments'), {
      'cartão inexistente': { cardId: 'nada' }, 'conta inexistente': { accountId: 'nada' }, 'data inexistente': { date: '2026-02-30' }, 'valor zero': { amount: 0 },
    }],
    ['plans', () => sample('plans'), {
      'mês inválido': { id: '2026-13' }, 'meta negativa': { goal: -1 }, 'mais de 100%': { uber: 101 }, 'divisão estranha': { split: 'x' },
      'dias demais': { uberDays: 32 }, 'plantões quebrados': { shiftCount: 1.5 }, 'plantão de graça': { shiftValue: 0 }, 'campo desconhecido': { extra: 1 },
    }],
    ['purchases', () => sample('purchases', (d) => !d.bought), {
      'sem nome': { name: ' ' }, 'nome longo': { name: 'x'.repeat(101) }, 'categoria estranha': { category: 'x' }, 'mês inválido': { month: '2026-13' },
      'pessoa estranha': { person: 'x' }, 'valor zero': { amount: 0 }, 'valor quebrado': { amount: 1.5 }, 'comprado sem data': { bought: true },
      'pendente com data': { boughtOn: '2026-07-10' }, 'data inexistente': { bought: true, boughtOn: '2026-02-30' }, 'despesa inválida': { expenseId: 'a/b' },
      'campo desconhecido': { price: 1 },
    }],
    ['goals', () => sample('goals'), { 'alvo zero': { target: 0 }, 'inicial negativo': { initial: -1 }, 'prazo inválido': { deadline: '2026-13' } }],
    ['contributions', () => sample('contributions', (d) => (d.amount as number) > 0), {
      'meta inexistente': { goalId: 'nada' }, 'valor zero': { amount: 0 }, 'retirada ligada a um mês': { amount: -5 }, 'data inexistente': { date: '2026-11-31' },
    }],
  ];
  for (const [name, base, changes] of cases) {
    it(name, async () => {
      await assertSucceeds(save(name, base()));
      for (const [label, over] of Object.entries(changes)) {
        await assertFails(save(name, { ...base(), ...over })).catch(() => { throw new Error(`aceitou: ${label}`); });
      }
      const missing = Object.keys(base()).filter((k) => !['past', 'id', 'need', 'costs', 'extra'].includes(k));
      for (const field of missing) {
        const { [field]: _gone, ...rest } = base();
        await assertFails(save(name, rest as RawDoc)).catch(() => { throw new Error(`aceitou sem ${field}`); });
      }
      await assertFails(setDoc(doc(gui(), `${HOUSE}/${name}/outro-id`), base()));
    });
  }
  it('29 de fevereiro só em ano bissexto', async () => {
    await assertSucceeds(save('entries', { ...plain(), date: '2028-02-29' }));
    await assertSucceeds(save('entries', { ...plain(), date: '2000-02-29' }));
    await assertFails(save('entries', { ...plain(), date: '2030-02-29' }));
  });
  it('categorias iniciais: todas aceitas sem documento, só no próprio tipo', async () => {
    const spend = { kind: 'expense', nature: 'fixed', method: 'pix', cardId: null, accountId: null, invoiceMonth: null, settled: false, settledOn: null };
    const earn = { ...spend, kind: 'income', nature: null, method: null };
    await Promise.all(DEFAULT_CATEGORIES.map(async (c) => {
      const [right, wrong] = c.kind === 'income' ? [earn, spend] : [spend, earn];
      await assertSucceeds(save('entries', { ...plain(), ...right, id: `ok-${c.id}`, categoryId: c.id }));
      await assertFails(save('entries', { ...plain(), ...wrong, id: `no-${c.id}`, categoryId: c.id }));
      await assertFails(save('categories', { ...c, kind: c.kind === 'income' ? 'expense' : 'income' } as unknown as RawDoc));
    }));
  });
  it('categoria arquivada continua valendo para quem a usa, e pode nascer junto com o lançamento', async () => {
    await assertSucceeds(save('categories', { ...sample('categories'), active: false }));
    await assertSucceeds(save('entries', { ...plain(), ...onCard, id: 'pets', categoryId: 'k' }));
    const db = gui();
    const batch = writeBatch(db);
    batch.set(doc(db, `${HOUSE}/categories/nova`), { ...sample('categories'), id: 'nova' });
    batch.set(doc(db, `${HOUSE}/entries/nova`), { ...plain(), ...onCard, id: 'nova', categoryId: 'nova' });
    await assertSucceeds(batch.commit());
  });
  it('cartão e compra podem nascer juntos', async () => {
    const db = gui();
    const batch = writeBatch(db);
    batch.set(doc(db, `${HOUSE}/cards/junto`), { ...sample('cards'), id: 'junto' });
    batch.set(doc(db, `${HOUSE}/entries/junto`), { ...plain(), ...onCard, cardId: 'junto', id: 'junto', categoryId: 'exp-lazer' });
    await assertSucceeds(batch.commit());
  });
});

it('cadastros não podem ser apagados, só arquivados; lançamentos podem', async () => {
  const db = gui();
  const marker = doc(db, `${HOUSE}/control/restore`);
  const at = (name: string) => doc(db, `${HOUSE}/${name}/apagar`);
  const names = ['cards', 'accounts', 'categories', 'goals'];
  for (const name of [...names, 'entries']) await assertSucceeds(setDoc(at(name), { ...sample(name, (d) => !d.seriesId), id: 'apagar' }));
  await assertSucceeds(deleteDoc(marker));
  for (const name of names) {
    await assertFails(deleteDoc(at(name)));
    await assertSucceeds(updateDoc(at(name), name === 'goals' ? { archived: true } : { active: false }));
  }
  await assertSucceeds(deleteDoc(at('entries')));
  // Criar o aviso no mesmo pacote não abre a exceção.
  const batch = writeBatch(db);
  batch.set(marker, { id: 'restore', by: 'gui', startedAt: 'x' });
  batch.delete(at('cards'));
  await assertFails(batch.commit());
  await assertSucceeds(setDoc(marker, { id: 'restore', by: 'gui', startedAt: 'x' }));
  for (const name of names) await assertSucceeds(deleteDoc(at(name)));
});
