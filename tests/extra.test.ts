import { describe, expect, it } from 'vitest';
import { exportBackup, exportCsv, parseBackup } from '../src/domain/backup';
import { createEntry, draftFrom, payInvoice, setSettled, updateEntry, validateDraft, type EntryDraft } from '../src/domain/commands';
import { extraIncome, planOf } from '../src/domain/extra';
import { ownCategory, renameAll } from '../src/domain/names';
import { buildReport } from '../src/domain/reports';
import { emptyPlan, SHIFT, UBER } from '../src/domain/seed';
import type { MonthPlan, Op } from '../src/domain/types';
import { emptyDatabase } from '../src/domain/types';
import { pair } from './fakes';
import { expense, fullDatabase, income, Sim } from './helpers';

const M = '2026-07';
const plan = (over: Partial<MonthPlan>, month = M): Op => ({ type: 'set', collection: 'plans', doc: { ...emptyPlan(month), ...over } });
const uber = (day: number, amount: number, costs = 0, over: Partial<EntryDraft> = {}) => income({
  description: 'Uber', categoryId: UBER, amount, costs, date: `2026-07-${String(day).padStart(2, '0')}`, settled: true, settledOn: '2026-07-10', ...over,
});
const shift = (day: number, amount: number, received = true) => income({
  description: 'Plantão', categoryId: SHIFT, person: 'tati', amount, date: `2026-07-${String(day).padStart(2, '0')}`,
  settled: received, settledOn: received ? '2026-07-10' : null,
});
const add = (sim: Sim, ...drafts: EntryDraft[]) => drafts.reduce((s, d) => s.run((l) => createEntry(d, l)), sim);
const month = (sim: Sim, m = M) => extraIncome(sim.ledger, m);
/** Salários de 5.000 e 3.000, despesas de 8.900: faltam 900. */
const home = () => add(new Sim(),
  income({ amount: 500000 }), income({ amount: 300000, categoryId: 'inc-salario-tati', person: 'tati' }),
  expense({ description: 'Aluguel', amount: 700000, categoryId: 'exp-moradia', need: 'essential' }),
  expense({ description: 'Passeio', amount: 190000, categoryId: 'exp-lazer', need: 'other' }));

describe('classificação das despesas', () => {
  it('é independente da categoria e separa previsto, pago e pendente', () => {
    const sim = add(new Sim(),
      expense({ amount: 10000, categoryId: 'exp-lazer', need: 'essential', settled: true, settledOn: '2026-07-10' }),
      expense({ amount: 2500, categoryId: 'exp-moradia', need: 'other' }));
    expect(sim.ledger.needs(M)).toEqual({
      essential: { planned: 10000, paid: 10000, pending: 0 }, other: { planned: 2500, paid: 0, pending: 2500 },
    });
  });
  it('despesa antiga usa a sugestão da categoria, sem ser alterada', () => {
    const sim = add(new Sim(), expense({ amount: 100, categoryId: 'exp-moradia' }), expense({ amount: 7, categoryId: 'exp-lazer' }));
    expect(sim.db.entries.every((e) => !('need' in e))).toBe(true);
    const { essential, other } = sim.ledger.needs(M);
    expect([essential.planned, other.planned]).toEqual([100, 7]);
  });
  it('vale em parcelas e recorrências, e mudar daqui para frente não mexe no passado', () => {
    const sim = add(new Sim(), expense({ repeat: 'recurring', need: 'essential' }), expense({ description: 'TV', repeat: 'installments', installments: 2, amount: 200, need: 'other' }));
    const item = sim.ledger.expenses('2026-08').find((o) => o.recurring)!;
    sim.run((l) => updateEntry(item, { ...draftFrom(item), need: 'other' }, 'following', l));
    expect(['2026-07', '2026-08', '2026-09'].map((m) => sim.ledger.needs(m).other.planned)).toEqual([100, 10100, 10000]);
  });
  it('fatura paga em parte: as duas classes somam exatamente o total do mês', () => {
    const credit = { method: 'credit', cardId: 'nu' } as const;
    const sim = add(new Sim(), expense({ ...credit, amount: 3333, need: 'essential' }), expense({ ...credit, amount: 6668, need: 'other' }));
    sim.run((l) => payInvoice(l.invoice('nu', M)!, 5000, '2026-07-10', null, l.today));
    const { essential, other } = sim.ledger.needs(M);
    const s = sim.ledger.summary(M);
    expect(essential.planned + other.planned).toBe(s.expensePlanned);
    expect(essential.paid + other.paid).toBe(5000);
    expect(essential.pending + other.pending).toBe(s.expensePending);
    expect(essential.paid).toBe(1666);
  });
  it('aparece nos relatórios e no CSV', () => {
    const sim = home();
    expect(buildReport(sim.ledger, M, 3).needs.essential.planned).toBe(700000);
    const csv = exportCsv(sim.ledger, [M]);
    expect(csv).toContain('"Essencial"');
    expect(csv).toContain('"Outras"');
  });
});

describe('necessidade de renda extra', () => {
  it('é o total de despesas menos as receitas previsíveis', () => {
    expect(month(home())).toMatchObject({
      essential: 700000, other: 190000, expenses: 890000, predictable: 800000, need: 90000, target: 90000, missing: 90000,
      salaries: { gui: 500000, tati: 300000, others: 0 },
    });
  });
  it('ganho extra não vira receita previsível: diminui o que falta, não a necessidade', () => {
    const e = month(add(home(), uber(3, 20000), income({ categoryId: 'inc-extra', amount: 5000 })));
    expect(e).toMatchObject({ need: 90000, received: 20000, expected: 5000, missing: 70000 });
  });
  it('sem necessidade quando as receitas cobrem, e a meta voluntária continua possível', () => {
    const sim = add(new Sim(), income({ amount: 1000 }), expense({ amount: 1000 }));
    expect(month(sim)).toMatchObject({ need: 0, target: 0, missing: 0 });
    sim.run(() => [plan({ goal: 40000 })]);
    expect(month(sim)).toMatchObject({ need: 0, target: 40000, missing: 40000 });
  });
  it('mês vazio não quebra', () => {
    expect(month(new Sim())).toMatchObject({ need: 0, missing: 0, gap: 0, uber: { average: null, daily: null }, shifts: { needed: 0 } });
  });
});

describe('Uber do Gui', () => {
  const start = () => new Sim('2026-07-01').run(() => [plan({ uber: 60000, uberDays: 6 })]);
  it('desconta os custos e guarda os dois valores', () => {
    const sim = add(new Sim(), uber(3, 20000, 4500));
    expect(sim.db.entries[0]).toMatchObject({ amount: 15500, costs: 4500 });
    expect(month(sim).uber).toMatchObject({ gross: 20000, costs: 4500, received: 15500 });
    expect(sim.ledger.summary(M).incomeReceived).toBe(15500);
  });
  it('recusa custo maior ou igual ao ganho', () => {
    expect(validateDraft(uber(3, 1000, 1000), new Sim().ledger).costs).toBeDefined();
  });
  it('editar parte do valor bruto, e retirar o custo devolve o valor cheio', () => {
    const sim = add(new Sim(), uber(3, 20000, 4500));
    const item = () => sim.ledger.incomes(M)[0];
    expect(draftFrom(item())).toMatchObject({ amount: 20000, costs: 4500 });
    sim.run((l) => updateEntry(item(), { ...draftFrom(item()), notes: 'chuva' }, 'one', l));
    expect(sim.db.entries[0]).toMatchObject({ amount: 15500, costs: 4500 });
    sim.run((l) => updateEntry(item(), { ...draftFrom(item()), costs: 0 }, 'one', l));
    expect(sim.db.entries[0].amount).toBe(20000);
    expect('costs' in sim.db.entries[0]).toBe(false);
  });
  it('recalcula a meta diária: ganhou mais, cai; ganhou menos, sobe', () => {
    const sim = start();
    expect(month(sim).uber.daily).toBe(10000);
    sim.today = '2026-07-10';
    add(sim, uber(2, 20000));
    expect(month(sim).uber).toMatchObject({ daysWorked: 1, daysLeft: 5, daily: 8000 });
    add(sim, uber(3, 4000));
    expect(month(sim).uber).toMatchObject({ daysLeft: 4, daily: 9000, average: 12000, missing: 36000 });
  });
  it('dois ganhos no mesmo dia contam um dia; previsto não conta como trabalhado', () => {
    const sim = add(new Sim(), uber(3, 100), uber(3, 200), uber(20, 999, 0, { settled: false, settledOn: null }));
    expect(month(sim).uber).toMatchObject({ daysWorked: 1, received: 300, average: 300 });
  });
  it('sem dias planejados ou com o mês encerrado, não inventa meta diária', () => {
    expect(month(new Sim().run(() => [plan({ uber: 60000 })])).uber.daily).toBeNull();
    expect(month(new Sim('2026-08-02').run(() => [plan({ uber: 60000, uberDays: 5 })])).uber).toMatchObject({ daily: null, calendarLeft: 0 });
  });
});

describe('plantões da Tati', () => {
  it('começa em R$ 300 e aceita valores diferentes em cada plantão', () => {
    const sim = add(new Sim().run(() => [plan({ shifts: 90000, shiftCount: 3 })]), shift(2, 30000), shift(5, 35000));
    expect(month(sim).shifts).toMatchObject({ value: 30000, needed: 3, planned: 3, done: 2, received: 65000, missing: 25000, missingShifts: 1 });
  });
  it('sem meta em dinheiro, a meta é a quantidade planejada vezes o valor', () => {
    expect(month(new Sim().run(() => [plan({ shiftCount: 4, shiftValue: 25000 })])).shifts.target).toBe(100000);
  });
  it('trabalhado e não recebido conta como realizado, mas não como dinheiro', () => {
    const sim = add(new Sim().run(() => [plan({ shifts: 60000 })]), shift(2, 30000, false), shift(25, 30000, false));
    expect(month(sim).shifts).toMatchObject({ done: 1, received: 0, awaiting: 30000, missing: 60000, missingShifts: 1 });
  });
  it('mudar o valor padrão vale dali em diante e não altera plantões registrados', () => {
    const sim = add(new Sim(), shift(2, 30000)).run(() => [plan({ shiftValue: 35000 })]);
    expect(month(sim).shifts).toMatchObject({ value: 35000, received: 30000 });
    expect([month(sim, '2026-06').shifts.value, month(sim, '2026-09').shifts.value]).toEqual([30000, 35000]);
  });
});

describe('distribuição', () => {
  it('em reais: diz se as metas cobrem a necessidade', () => {
    const sim = home().run(() => [plan({ uber: 60000, shifts: 30000 })]);
    expect(month(sim)).toMatchObject({ gap: 0, uber: { target: 60000 }, shifts: { target: 30000 } });
    sim.run(() => [plan({ uber: 50000, shifts: 30000 })]);
    expect(month(sim).gap).toBe(10000);
  });
  it('em porcentagem: acompanha a necessidade e não perde centavos', () => {
    const sim = home().run(() => [plan({ split: 'percent', uber: 33, shifts: 67 })]);
    add(sim, expense({ amount: 1 }));
    const e = month(sim);
    expect(e.uber.target + e.shifts.target).toBe(90001);
    expect(e.gap).toBe(0);
  });
  it('passar da meta em uma atividade reduz o que falta no geral, uma vez só', () => {
    const sim = add(home().run(() => [plan({ uber: 60000, shifts: 30000 })]), uber(2, 70000));
    const e = month(sim);
    expect(e).toMatchObject({ received: 70000, missing: 20000, uber: { missing: 0 }, shifts: { missing: 30000 } });
    add(sim, shift(3, 30000));
    expect(month(sim)).toMatchObject({ received: 100000, missing: 0, otherReceived: 0 });
    expect(sim.ledger.summary(M).incomePlanned).toBe(900000);
  });
  it('mudar ou desfazer metas não mexe nos ganhos', () => {
    const sim = add(home(), uber(2, 70000));
    const before = sim.db.entries;
    sim.run(() => [plan({ uber: 1 })]).run(() => [plan({})]);
    expect(sim.db.entries).toBe(before);
  });
  it('marcar e desmarcar como recebido atualiza tudo na hora', () => {
    const sim = add(home().run(() => [plan({ uber: 90000 })]), uber(2, 70000));
    sim.run((l) => setSettled(l.incomes(M).find((o) => o.categoryId === UBER)!, false, l.today));
    expect(month(sim)).toMatchObject({ received: 0, expected: 70000, missing: 90000 });
  });
});

it('mudança de mês: metas, ganhos e sobras não passam para o seguinte', () => {
  const sim = add(home().run(() => [plan({ goal: 200000, uber: 60000, uberDays: 5, shiftCount: 3 })]), uber(2, 99999));
  expect(planOf(sim.ledger, '2026-08')).toEqual(emptyPlan('2026-08'));
  expect(month(sim, '2026-08')).toMatchObject({ target: 0, received: 0, uber: { target: 0, daysWorked: 0 }, shifts: { target: 0 } });
});

describe('nomes livres', () => {
  const own = (sim: Sim, name: string, over = {}) => {
    const { category, ops } = ownCategory(sim.ledger, 'income', name, over);
    sim.run(() => ops);
    return category;
  };
  it('reaproveita a fonte com outra grafia, a que já vem no app e a arquivada', () => {
    const sim = new Sim();
    const a = own(sim, 'Comissão CarpoLog', { extra: true });
    expect(own(sim, '  comissao  carpolog ').id).toBe(a.id);
    expect(own(sim, 'uber').id).toBe(UBER);
    sim.run(() => [{ type: 'set', collection: 'categories', doc: { ...a, active: false } }]);
    expect(own(sim, 'Comissão CarpoLog')).toMatchObject({ id: a.id, active: true });
    expect(sim.db.categories).toHaveLength(1);
  });
  it('renomear a fonte mantém os lançamentos, e o nome antigo pode nascer de novo', () => {
    const sim = new Sim();
    const a = own(sim, 'Venda');
    add(sim, income({ categoryId: a.id, amount: 100 }));
    sim.run(() => [{ type: 'set', collection: 'categories', doc: { ...a, name: 'Vendas usadas' } }]);
    expect(buildReport(sim.ledger, M, 1).sources).toMatchObject([{ category: { name: 'Vendas usadas' }, amount: 100 }]);
    expect(own(sim, 'Venda').id).not.toBe(a.id);
  });
  it('fonte previsível entra na conta das receitas; renda extra, não', () => {
    const sim = home();
    add(sim, income({ categoryId: own(sim, 'Aluguel recebido', { extra: false }).id, amount: 50000 }));
    add(sim, income({ categoryId: own(sim, 'Freelance', { extra: true }).id, amount: 30000, settled: true, settledOn: '2026-07-10' }));
    expect(month(sim)).toMatchObject({ need: 40000, salaries: { others: 50000 }, otherReceived: 30000, missing: 10000 });
  });
  it('nome da despesa não depende de categoria nem de classificação, e some por nome no relatório', () => {
    const sim = add(new Sim(),
      expense({ description: 'Manutenção do carro', amount: 100, categoryId: 'exp-transporte', need: 'other' }),
      expense({ description: 'manutencao do carro', amount: 50, categoryId: 'exp-outros', need: 'essential' }));
    expect(buildReport(sim.ledger, M, 1).names).toMatchObject([{ amount: 150 }]);
    expect(sim.ledger.names('expense')).toHaveLength(1);
  });
  it('trocar o nome em todos preserva valores, baixas e recorrências', () => {
    const sim = add(new Sim(), expense({ description: 'Luz', repeat: 'recurring' }), expense({ description: 'luz', amount: 77, settled: true, settledOn: '2026-07-10' }), expense({ description: 'Água' }));
    const before = sim.ledger.summary(M);
    sim.run((l) => renameAll(l, 'expense', 'Luz', 'Energia', []));
    expect(sim.ledger.expenses('2026-09').map((o) => o.description)).toEqual(['Energia']);
    expect(sim.ledger.expenses(M).map((o) => o.description).sort()).toEqual(['Energia', 'Energia', 'Água'].sort());
    expect(sim.ledger.summary(M)).toEqual(before);
  });
});

describe('dois aparelhos', () => {
  it('fonte com o mesmo nome criada ao mesmo tempo vira uma só, com os dois lançamentos', async () => {
    const { server, gui, tati, settle } = await pair();
    gui.disconnect();
    tati.disconnect();
    for (const [d, name, extra] of [[gui, 'Presente', true], [tati, 'presente ', false]] as const) {
      d.run((l) => {
        const { category, ops } = ownCategory(l, 'income', name, { extra });
        const next = new Sim(l.today, { ...l.db, categories: [...l.db.categories, category] }).ledger;
        return [...ops, ...createEntry(income({ categoryId: category.id, description: d.me }), next)];
      });
    }
    await gui.connect();
    await tati.connect();
    await settle();
    expect(server.db.categories).toHaveLength(1);
    expect(server.db.entries.map((e) => e.categoryId)).toEqual(Array(2).fill(server.db.categories[0].id));
    expect([gui, tati].flatMap((d) => d.seen.problems)).toEqual([]);
    expect(gui.seen.db).toEqual(tati.seen.db);
  });
  it('metas do mesmo mês definidas juntas pela primeira vez se completam', async () => {
    const { server, gui, tati, settle } = await pair();
    gui.disconnect();
    tati.disconnect();
    gui.run((l) => [{ type: 'set', collection: 'plans', doc: { ...planOf(l, M), uber: 60000, uberDays: 8 } }]);
    tati.run((l) => [{ type: 'set', collection: 'plans', doc: { ...planOf(l, M), shifts: 30000, shiftValue: 35000 } }]);
    await gui.connect();
    await tati.connect();
    await settle();
    expect(server.db.plans).toEqual([{ ...emptyPlan(M), uber: 60000, uberDays: 8, shifts: 30000, shiftValue: 35000 }]);
  });
  it('a mesma meta com valores diferentes vira pergunta; reais e porcentagem não se misturam', async () => {
    const { server, gui, tati, settle } = await pair();
    tati.disconnect();
    tati.run((l) => [{ type: 'set', collection: 'plans', doc: { ...planOf(l, M), split: 'percent', shifts: 40 } }]);
    gui.run((l) => [{ type: 'set', collection: 'plans', doc: { ...planOf(l, M), uber: 60000 } }]);
    await gui.idle();
    await tati.connect();
    await settle();
    expect(server.db.plans).toMatchObject([{ split: 'value', uber: 60000, shifts: null }]);
    expect(tati.seen.problems).toHaveLength(1);
  });
  it('desfazer uma meta não apaga a que o outro definiu depois', async () => {
    const { server, gui, tati, settle } = await pair();
    const change = gui.run((l) => [{ type: 'set', collection: 'plans', doc: { ...planOf(l, M), uber: 60000 } }]);
    await settle();
    tati.run((l) => [{ type: 'set', collection: 'plans', doc: { ...planOf(l, M), shifts: 30000 } }]);
    await settle();
    gui.undo(change);
    await settle();
    expect(server.db.plans).toEqual([{ ...emptyPlan(M), shifts: 30000 }]);
  });
  it('ganhos registrados ao mesmo tempo somam, e reenvio depois de queda não duplica', async () => {
    const { server, gui, tati, settle } = await pair();
    gui.fail = (n) => (n === 0 ? 'after' : null);
    gui.run((l) => createEntry(uber(3, 20000), l));
    tati.run((l) => createEntry(shift(3, 30000), l));
    await settle();
    expect(server.db.entries).toHaveLength(2);
    expect(extraIncome(tati.ledger, M).received).toBe(50000);
  });
  it('um muda o valor e o outro a classificação: ficam os dois', async () => {
    const { server, gui, tati, settle } = await pair();
    gui.run((l) => createEntry(expense(), l));
    await settle();
    const edit = (d: typeof gui, over: Partial<EntryDraft>) => d.run((l) => updateEntry(l.expenses(M)[0], { ...draftFrom(l.expenses(M)[0]), ...over }, 'one', l));
    tati.disconnect();
    edit(tati, { need: 'other' });
    edit(gui, { amount: 555 });
    await gui.idle();
    await tati.connect();
    await settle();
    expect(server.db.entries[0]).toMatchObject({ amount: 555, need: 'other' });
  });
});

describe('backup', () => {
  it('aceita o arquivo da versão anterior, sem planos', () => {
    const { plans: _plans, purchases: _purchases, ...old } = emptyDatabase();
    const text = (version: number) => JSON.stringify({ app: 'fin-dash', version, data: old });
    expect(parseBackup(text(1)).plans).toEqual([]);
    expect(() => parseBackup(text(2))).toThrow('incompleto');
  });
  it('leva os campos novos', () => {
    const db = fullDatabase();
    const back = parseBackup(exportBackup(db));
    expect(back.plans).toEqual(db.plans);
    expect(back.entries.some((e) => e.costs === 4500)).toBe(true);
  });
});
