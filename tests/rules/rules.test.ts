import { readFileSync } from 'node:fs';
import {
  assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, type Firestore } from 'firebase/firestore';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { contribute, createEntry, payInvoice, setSettled } from '../../src/domain/commands';
import type { Goal, Op } from '../../src/domain/types';
import { card, expense, income, Sim } from '../helpers';

let env: RulesTestEnvironment;
const as = (email: string, verified = true) =>
  env.authenticatedContext(email, { email, email_verified: verified }).firestore() as unknown as Firestore;
const path = (name: string, id: string) => `households/gui-tati/${name}/${id}`;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-fin-dash',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore() as unknown as Firestore, 'members/gui@example.com'), { person: 'gui' });
    await setDoc(doc(context.firestore() as unknown as Firestore, 'findash/dados_compartilhados'), { cards: [] });
  });
});
afterAll(() => env.cleanup());

it('estranhos, e-mails não verificados e visitantes não leem nem gravam', async () => {
  const guest = env.unauthenticatedContext().firestore() as unknown as Firestore;
  for (const db of [guest, as('outro@example.com'), as('gui@example.com', false)]) {
    await assertFails(getDocs(collection(db, 'households/gui-tati/entries')));
    await assertFails(setDoc(doc(db, path('accounts', 'a')), { id: 'a' }));
    await assertFails(getDoc(doc(db, 'findash/dados_compartilhados')));
  }
});

it('ninguém se inclui na lista de membros', async () => {
  await assertFails(setDoc(doc(as('outro@example.com'), 'members/outro@example.com'), { person: 'gui' }));
  await assertFails(getDocs(collection(as('gui@example.com'), 'members')));
  await assertSucceeds(getDoc(doc(as('gui@example.com'), 'members/gui@example.com')));
});

it('aceita tudo que o app grava', async () => {
  const db = as('gui@example.com');
  const goal: Goal = {
    id: 'g', name: 'Reserva', type: 'reserve', target: 100, initial: 0, deadline: null, archived: false, createdAt: '',
  };
  const written: Op[] = [
    { type: 'set', collection: 'cards', doc: card }, { type: 'set', collection: 'goals', doc: goal },
  ];
  const sim = new Sim('2026-07-10', { goals: [goal] });
  const run = (action: (l: Sim['ledger']) => Op[]) => sim.run((l) => {
    const ops = action(l);
    written.push(...ops);
    return ops;
  });
  run((l) => createEntry(income({ settled: true, settledOn: '2026-07-10' }), l));
  run((l) => createEntry(expense({ repeat: 'recurring' }), l));
  run((l) => createEntry(expense({ method: 'credit', cardId: 'nu', repeat: 'installments' }), l));
  run((l) => createEntry(expense({ method: 'credit', cardId: 'nu' }), l));
  run((l) => setSettled(l.expenses('2026-08').find((o) => !o.cardId)!, true, '2026-07-10'));
  run((l) => payInvoice(l.invoice('nu', '2026-07')!, 100, '2026-07-10', null, l.today));
  run((l) => contribute(goal, { amount: 100, date: '2026-07-10', month: '2026-07', person: 'gui' }, l));
  for (const op of written) {
    if (op.type === 'set') await assertSucceeds(setDoc(doc(db, path(op.collection, op.doc.id)), { ...op.doc }));
  }
  expect((await getDocs(collection(db, 'households/gui-tati/entries'))).size).toBe(3);
  await assertSucceeds(deleteDoc(doc(db, path('cards', 'nu'))));
});

it('recusa dados corrompidos', async () => {
  const db = as('gui@example.com');
  const [op] = createEntry(expense(), new Sim().ledger);
  if (op.type !== 'set' || op.collection !== 'entries') throw new Error();
  const save = (over: object) => setDoc(doc(db, path('entries', op.doc.id)), { ...op.doc, ...over });
  await assertSucceeds(save({}));
  await assertFails(save({ amount: 10.5 }));
  await assertFails(save({ amount: -100 }));
  await assertFails(save({ date: '10/07/2026' }));
  await assertFails(save({ id: 'outro' }));
  await assertFails(save({ cardId: 'nu', invoiceMonth: '2026-07', settled: true, settledOn: '2026-07-10' }));
  await assertFails(setDoc(doc(db, path('qualquer', 'x')), { id: 'x' }));
});
