import { describe, expect, it } from 'vitest';
import { invoiceDates, invoiceMonthFor } from '../src/domain/cards';
import {
  changeCycle, contribute, createEntry, deleteContribution, deleteEntry, draftFrom, payInvoice, setSettled, updateEntry,
  validateDraft,
} from '../src/domain/commands';
import { addMonths, isDate, monthRange } from '../src/domain/dates';
import { parseMoney } from '../src/domain/money';
import { buildReport, findAdjustments } from '../src/domain/reports';
import { setArchived } from '../src/domain/archive';
import { Ledger } from '../src/domain/ledger';
import type { Account, Category, Goal } from '../src/domain/types';
import { card, expense, goal, income, Sim } from './helpers';

const credit = { method: 'credit', cardId: 'nu' } as const;
const find = (sim: Sim, month: string, name: string) =>
  sim.ledger.occurrences(month).find((o) => o.description === name)!;

describe('dinheiro e datas', () => {
  it('lê valores em reais sem adivinhar', () => {
    expect(['1.234,56', '1234,5', '1234.56', 'R$ 50', '1.234', '0,10'].map(parseMoney))
      .toEqual([123456, 123450, 123456, 5000, 123400, 10]);
    expect(['', 'abc', '1,2,3', '-5', '1.23.4', '10,999'].map(parseMoney)).toEqual(Array(6).fill(null));
  });
  it('soma meses virando o ano e recusa datas inexistentes', () => {
    expect(addMonths('2026-11', 3)).toBe('2027-02');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(isDate('2026-02-29')).toBe(false);
    expect(isDate('2028-02-29')).toBe(true);
  });
});

describe('parcelas', () => {
  it('R$ 900 em 3x gera três lançamentos de R$ 300', () => {
    const sim = new Sim().run((l) => createEntry(
      expense({ description: 'TV', amount: 90000, repeat: 'installments', installments: 3 }), l));
    const amounts = monthRange('2026-06', 6).map((m) => sim.ledger.summary(m).expensePlanned);
    expect(amounts).toEqual([0, 30000, 30000, 30000, 0, 0]);
    expect(find(sim, '2026-08', 'TV').installment).toEqual({ number: 2, total: 3 });
  });
  it('não perde centavos ao dividir', () => {
    const sim = new Sim().run((l) => createEntry(
      expense({ amount: 10000, repeat: 'installments', installments: 3 }), l));
    expect(monthRange('2026-07', 3).map((m) => sim.ledger.summary(m).expensePlanned)).toEqual([3334, 3333, 3333]);
  });
  it('acompanha pagas e pendentes', () => {
    const sim = new Sim().run((l) => createEntry(
      expense({ description: 'TV', amount: 90000, repeat: 'installments', installments: 3 }), l));
    sim.run(() => setSettled(find(sim, '2026-07', 'TV'), true, '2026-07-10'));
    const plan = sim.ledger.installmentPlan(sim.db.series[0]);
    expect(plan).toMatchObject({ paid: 1, remaining: 2, remainingAmount: 60000, lastMonth: '2026-09' });
  });
  it('aceita um financiamento já em andamento', () => {
    const sim = new Sim().run((l) => createEntry(expense({
      description: 'Carro', amount: 120000, amountMode: 'each',
      repeat: 'installments', installments: 48, firstInstallment: 11,
    }), l));
    expect(sim.ledger.summary('2026-06').expensePlanned).toBe(0);
    expect(find(sim, '2026-07', 'Carro').installment).toEqual({ number: 11, total: 48 });
    expect(sim.ledger.installmentPlan(sim.db.series[0])).toMatchObject({ paid: 10, remaining: 38 });
    expect(sim.ledger.summary('2029-08').expensePlanned).toBe(120000);
    expect(sim.ledger.summary('2029-09').expensePlanned).toBe(0);
  });
  it('dia 31 cai no último dia dos meses curtos', () => {
    const sim = new Sim('2026-01-01').run((l) => createEntry(
      expense({ date: '2026-01-31', repeat: 'installments', installments: 3, amount: 300 }), l));
    expect(monthRange('2026-01', 3).map((m) => sim.ledger.expenses(m)[0].date))
      .toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });
});

describe('recorrências', () => {
  const rent = () => new Sim().run((l) => createEntry(
    expense({ description: 'Aluguel', amount: 200000, nature: 'fixed', repeat: 'recurring' }), l));

  it('projeta sem fim e respeita intervalo e término', () => {
    expect(rent().ledger.summary('2031-07').expensePlanned).toBe(200000);
    const sim = new Sim().run((l) => createEntry(
      expense({ repeat: 'recurring', intervalMonths: 3, endMonth: '2027-01' }), l));
    expect(monthRange('2026-07', 12).map((m) => sim.ledger.expenses(m).length))
      .toEqual([1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0]);
  });
  it('editar só um mês não afeta os outros', () => {
    const sim = rent();
    const item = find(sim, '2026-08', 'Aluguel');
    sim.run((l) => updateEntry(item, { ...draftFrom(item), amount: 250000 }, 'one', l));
    expect(monthRange('2026-07', 3).map((m) => sim.ledger.summary(m).expensePlanned)).toEqual([200000, 250000, 200000]);
  });
  it('reajuste vale deste mês em diante e preserva o que já foi pago', () => {
    const sim = rent();
    sim.run(() => setSettled(find(sim, '2026-07', 'Aluguel'), true, '2026-07-10'));
    sim.run(() => setSettled(find(sim, '2026-10', 'Aluguel'), true, '2026-07-10'));
    const item = find(sim, '2026-08', 'Aluguel');
    sim.run((l) => updateEntry(item, { ...draftFrom(item), amount: 220000 }, 'following', l));
    expect(monthRange('2026-07', 5).map((m) => sim.ledger.summary(m).expensePlanned))
      .toEqual([200000, 220000, 220000, 200000, 220000]);
    expect(sim.ledger.expenses('2026-10')).toHaveLength(1);
  });
  it('recusa trocar o mês de toda a sequência', () => {
    const sim = rent();
    const item = find(sim, '2026-08', 'Aluguel');
    expect(() => updateEntry(item, { ...draftFrom(item), date: '2026-09-01' }, 'following', sim.ledger)).toThrow();
  });
  it('remove um, os próximos ou todos', () => {
    const count = (s: Sim) => monthRange('2026-07', 5).map((m) => s.ledger.expenses(m).length);
    let sim = rent();
    sim.run((l) => deleteEntry(find(sim, '2026-08', 'Aluguel'), 'one', l));
    expect(count(sim)).toEqual([1, 0, 1, 1, 1]);
    sim.run((l) => deleteEntry(find(sim, '2026-10', 'Aluguel'), 'following', l));
    expect(count(sim)).toEqual([1, 0, 1, 0, 0]);
    sim.run((l) => deleteEntry(find(sim, '2026-07', 'Aluguel'), 'all', l));
    expect(count(sim)).toEqual([0, 0, 0, 0, 0]);
    expect(sim.db.entries).toEqual([]);
    sim = rent();
    sim.run(() => setSettled(find(sim, '2026-09', 'Aluguel'), true, '2026-07-10'));
    sim.run((l) => deleteEntry(find(sim, '2026-07', 'Aluguel'), 'following', l));
    expect(count(sim)).toEqual([0, 0, 1, 0, 0]);
  });
  it('alternar pago e pendente não duplica', () => {
    const sim = rent();
    for (const paid of [true, false, true]) {
      sim.run(() => setSettled(find(sim, '2026-07', 'Aluguel'), paid, '2026-07-10'));
    }
    expect(sim.ledger.summary('2026-07')).toMatchObject({ expensePlanned: 200000, expensePaid: 200000 });
  });
});

describe('cartões', () => {
  it('define a fatura pelo fechamento, inclusive na virada do mês', () => {
    expect(invoiceMonthFor('2026-07-14', card)).toBe('2026-07');
    expect(invoiceMonthFor('2026-07-15', card)).toBe('2026-08');
    const late = { closingDay: 28, dueDay: 5 };
    expect(invoiceMonthFor('2026-07-27', late)).toBe('2026-08');
    expect(invoiceMonthFor('2026-12-28', late)).toBe('2027-02');
    expect(invoiceDates('2026-08', late)).toEqual({ closing: '2026-07-28', due: '2026-08-05' });
  });
  it('compra e pagamento da fatura contam uma única vez', () => {
    const sim = new Sim().run((l) => createEntry(expense({ ...credit, amount: 30000 }), l));
    expect(sim.ledger.summary('2026-07')).toMatchObject({ expensePlanned: 30000, expensePaid: 0, expensePending: 30000 });
    sim.run((l) => payInvoice(l.invoice('nu', '2026-07')!, 30000, '2026-07-10', null, l.today));
    expect(sim.ledger.summary('2026-07')).toMatchObject({ expensePlanned: 30000, expensePaid: 30000, expensePending: 0 });
    expect(sim.ledger.expenses('2026-07')[0].settled).toBe(true);
    expect(sim.ledger.bills('2026-07')).toHaveLength(1);
  });
  it('trata pagamento parcial e recusa excesso', () => {
    const sim = new Sim().run((l) => createEntry(expense({ ...credit, amount: 30000 }), l));
    const invoice = sim.ledger.invoice('nu', '2026-07')!;
    expect(() => payInvoice(invoice, 30001, '2026-07-10', null, sim.today)).toThrow();
    sim.run(() => payInvoice(invoice, 10000, '2026-07-10', null, sim.today));
    expect(sim.ledger.invoice('nu', '2026-07')).toMatchObject({ paid: 10000, pending: 20000, status: 'open' });
    sim.run((l) => payInvoice(l.invoice('nu', '2026-07')!, 20000, '2026-07-10', null, l.today));
    expect(sim.ledger.invoice('nu', '2026-07')!.status).toBe('paid');
  });
  it('dois pagamentos feitos ao mesmo tempo, em aparelhos diferentes, são somados', () => {
    const sim = new Sim().run((l) => createEntry(expense({ ...credit, amount: 30000 }), l));
    const invoice = sim.ledger.invoice('nu', '2026-07')!;
    const both = [10000, 20000].map((amount) => payInvoice(invoice, amount, '2026-07-10', null, sim.today));
    both.forEach((ops) => sim.run(() => ops));
    expect(sim.ledger.invoice('nu', '2026-07')).toMatchObject({ paid: 30000, pending: 0, status: 'paid' });
  });
  it('trocar fechamento e vencimento não muda as datas das faturas antigas', () => {
    const changed = changeCycle(card, 28, 5, '2026-07-10');
    for (const month of ['2026-05', '2026-06', '2026-07']) expect(invoiceDates(month, changed)).toEqual(invoiceDates(month, card));
    expect(invoiceDates('2026-08', changed)).toEqual({ closing: '2026-07-28', due: '2026-08-05' });
    // Compra de hoje ainda usa a fatura aberta; a de depois do fechamento já segue os dias novos.
    expect(invoiceMonthFor('2026-07-10', changed)).toBe('2026-07');
    expect(invoiceMonthFor('2026-07-20', changed)).toBe('2026-08');
    // Corrigir de novo no mesmo dia não cria um período que nunca valeu.
    const fixed = changeCycle(changed, 27, 4, '2026-07-10');
    expect(fixed.past).toEqual(changed.past);
    expect(changeCycle(fixed, 10, 20, '2026-09-01').past).toHaveLength(2);
  });
  it('fatura atrasada continua atrasada depois de trocar o vencimento', () => {
    const sim = new Sim('2026-07-25').run((l) => createEntry(expense({ ...credit, date: '2026-07-10' }), l));
    sim.db = { ...sim.db, cards: [changeCycle(card, 20, 30, '2026-07-25')] };
    expect(sim.ledger.invoice('nu', '2026-07')).toMatchObject({ due: '2026-07-22', status: 'overdue' });
  });
  it('fechamento no dia 31 vale o último dia dos meses curtos', () => {
    const c31 = { closingDay: 31, dueDay: 10 };
    expect(invoiceMonthFor('2026-02-27', c31)).toBe('2026-03');
    expect(invoiceMonthFor('2026-02-28', c31)).toBe('2026-04');
    expect(invoiceMonthFor('2026-04-30', c31)).toBe('2026-06');
    expect(invoiceMonthFor('2026-03-30', c31)).toBe('2026-04');
    expect(invoiceMonthFor('2026-03-31', c31)).toBe('2026-05');
  });
  it('em qualquer ciclo e data, a compra cai na primeira fatura que ainda não fechou', () => {
    for (let closingDay = 1; closingDay <= 31; closingDay++) for (const dueDay of [1, 5, 15, 28, 31]) {
      if (closingDay === dueDay) continue;
      const cycle = { closingDay, dueDay };
      for (const date of ['2026-01-31', '2026-02-01', '2026-02-28', '2028-02-29', '2026-04-30', '2026-12-31', '2026-06-15']) {
        const month = invoiceMonthFor(date, cycle);
        expect(invoiceDates(month, cycle).closing > date).toBe(true);
        expect(invoiceDates(addMonths(month, -1), cycle).closing <= date).toBe(true);
      }
    }
  });
  it('compra cujo cartão sumiu continua na soma do mês', () => {
    const sim = new Sim().run((l) => createEntry(expense({ ...credit, amount: 30000 }), l));
    sim.db = { ...sim.db, cards: [] };
    expect(sim.ledger.summary('2026-07').expensePlanned).toBe(30000);
  });
  it('parcela na fatura certa mesmo com meses curtos', () => {
    const edge = { ...card, closingDay: 30, dueDay: 7 };
    const sim = new Sim('2026-01-01', { cards: [edge] }).run((l) => createEntry(
      expense({ ...credit, date: '2026-01-29', amount: 40000, repeat: 'installments', installments: 4 }), l));
    expect(monthRange('2026-02', 5).map((m) => sim.ledger.invoice('nu', m)!.total))
      .toEqual([10000, 10000, 10000, 10000, 0]);
  });
  it('mudar o fechamento do cartão não mexe em faturas antigas', () => {
    const sim = new Sim().run((l) => createEntry(expense({ ...credit, repeat: 'installments', amount: 20000 }), l));
    sim.db = { ...sim.db, cards: [{ ...card, closingDay: 5 }] };
    expect(sim.ledger.invoice('nu', '2026-07')!.total).toBe(10000);
    expect(sim.ledger.invoice('nu', '2026-08')!.total).toBe(10000);
  });
  it('limite considera parcelas futuras, mas não assinaturas futuras', () => {
    const sim = new Sim()
      .run((l) => createEntry(expense({ ...credit, amount: 90000, repeat: 'installments', installments: 3 }), l))
      .run((l) => createEntry(expense({ ...credit, amount: 5000, repeat: 'recurring' }), l));
    expect(sim.ledger.cardUsage(card)).toEqual({ used: 95000, available: 405000, futureInstallments: 60000 });
    sim.run((l) => payInvoice(l.invoice('nu', '2026-07')!, 35000, '2026-07-10', null, l.today));
    expect(sim.ledger.cardUsage(card).used).toBe(60000);
  });
  it('compra apagada depois do pagamento vira crédito, sem saldo negativo', () => {
    const sim = new Sim().run((l) => createEntry(expense({ ...credit, amount: 30000 }), l));
    sim.run((l) => payInvoice(l.invoice('nu', '2026-07')!, 30000, '2026-07-10', null, l.today));
    sim.run((l) => deleteEntry(l.expenses('2026-07')[0], 'one', l));
    expect(sim.ledger.invoice('nu', '2026-07')).toMatchObject({ total: 0, paid: 0, credit: 30000 });
    expect(sim.ledger.summary('2026-07').expensePaid).toBe(0);
  });
  it('estados da fatura seguem o calendário', () => {
    const status = (today: string) => {
      const sim = new Sim('2026-07-10').run((l) => createEntry(expense({ ...credit }), l));
      sim.today = today;
      return sim.ledger.invoice('nu', '2026-07')!.status;
    };
    expect(['2026-06-01', '2026-07-14', '2026-07-15', '2026-07-22', '2026-07-23'].map(status))
      .toEqual(['future', 'open', 'closed', 'closed', 'overdue']);
  });
});

describe('mês', () => {
  it('calcula previsto e realizado, positivo e negativo', () => {
    const sim = new Sim()
      .run((l) => createEntry(income({ settled: true, settledOn: '2026-07-05', date: '2026-07-05' }), l))
      .run((l) => createEntry(income({ description: 'Uber', categoryId: 'inc-uber', amount: 100000 }), l))
      .run((l) => createEntry(expense({ amount: 250000, settled: true, settledOn: '2026-07-06' }), l))
      .run((l) => createEntry(expense({ amount: 50000 }), l));
    expect(sim.ledger.summary('2026-07')).toMatchObject({
      incomePlanned: 600000, incomeReceived: 500000, incomePending: 100000,
      expensePlanned: 300000, expensePaid: 250000, expensePending: 50000,
      projected: 300000, realized: 250000, shortfall: 0, available: 300000, commitment: 0.5,
    });
    sim.run((l) => createEntry(expense({ amount: 400000 }), l));
    expect(sim.ledger.summary('2026-07')).toMatchObject({ projected: -100000, shortfall: 100000, available: 0 });
  });
  it('meses são independentes: nada é carregado para o seguinte', () => {
    const sim = new Sim().run((l) => createEntry(income({}), l));
    expect(sim.ledger.summary('2026-08')).toMatchObject({ incomePlanned: 0, projected: 0, realized: 0, available: 0 });
  });
  it('pagar depois da virada não muda o mês do compromisso', () => {
    const sim = new Sim('2026-08-02').run((l) => createEntry(
      expense({ date: '2026-07-30', settled: true, settledOn: '2026-08-02' }), l));
    expect(sim.ledger.summary('2026-07').expensePaid).toBe(10000);
    expect(sim.ledger.summary('2026-08').expensePaid).toBe(0);
  });
  it('lista atrasados de meses anteriores sem somá-los', () => {
    const sim = new Sim().run((l) => createEntry(expense({ date: '2026-05-10' }), l));
    expect(sim.ledger.overdueBefore('2026-07')).toHaveLength(1);
    expect(sim.ledger.summary('2026-07').expensePlanned).toBe(0);
  });
});

describe('metas', () => {
  const goal: Goal = {
    id: 'g', name: 'Reserva', type: 'reserve', target: 1000000, initial: 5000,
    deadline: null, archived: false, createdAt: '',
  };
  const input = { date: '2026-07-10', person: 'gui' as const };
  it('direciona o excedente sem virar despesa e sem passar do disponível', () => {
    const sim = new Sim('2026-07-10', { goals: [goal] }).run((l) => createEntry(income({ amount: 100000 }), l));
    sim.run((l) => contribute(goal, { ...input, amount: 60000, month: '2026-07' }, l));
    expect(sim.ledger.summary('2026-07')).toMatchObject({ projected: 100000, allocated: 60000, available: 40000, expensePlanned: 0 });
    expect(sim.ledger.goalBalance(goal)).toBe(65000);
    expect(() => contribute(goal, { ...input, amount: 40001, month: '2026-07' }, sim.ledger)).toThrow();
    expect(() => contribute(goal, { ...input, amount: -65001, month: null }, sim.ledger)).toThrow();
    sim.run((l) => contribute(goal, { ...input, amount: -65000, month: null }, l));
    const deposit = sim.db.contributions.find((c) => c.amount > 0)!;
    expect(() => deleteContribution(deposit, goal, sim.ledger)).toThrow();
  });
});

describe('validação', () => {
  const errors = (draft: ReturnType<typeof expense>) => Object.keys(validateDraft(draft, new Sim().ledger));
  it('recusa lançamentos inconsistentes', () => {
    expect(errors(expense())).toEqual([]);
    expect(errors(expense({ description: ' ' }))).toEqual(['description']);
    expect(errors(expense({ amount: 0 }))).toEqual(['amount']);
    expect(errors(expense({ amount: 1.5 }))).toEqual(['amount']);
    expect(errors(expense({ date: '2026-02-30' }))).toEqual(['date']);
    expect(errors(expense({ method: 'credit' }))).toEqual(['cardId']);
    expect(errors(expense({ categoryId: 'inc-uber' }))).toEqual(['categoryId']);
    expect(errors(expense({ settled: true, settledOn: '2026-07-11' }))).toEqual(['settledOn']);
    expect(errors(expense({ repeat: 'installments', installments: 1 }))).toEqual(['installments']);
    expect(errors(expense({ repeat: 'recurring', endMonth: '2026-06' }))).toEqual(['endMonth']);
  });
  it('recusa ano digitado errado, mas deixa editar uma parcela distante', () => {
    for (const date of ['2206-07-10', '9999-07-10', '1926-07-10', '2062-07-10']) expect(errors(expense({ date }))).toEqual(['date']);
    expect(errors(expense({ date: '2036-07-10' }))).toEqual([]);
    const sim = new Sim().run((l) => createEntry(expense({ repeat: 'installments', installments: 360, amount: 360000 }), l));
    const far = sim.ledger.expenses('2050-07')[0];
    sim.run((l) => updateEntry(far, { ...draftFrom(far), amount: 2000 }, 'one', l));
    expect(sim.ledger.summary('2050-07').expensePlanned).toBe(2000);
  });
});

describe('relatórios', () => {
  it('fecha com o planejamento e separa por pessoa e tipo', () => {
    const sim = new Sim()
      .run((l) => createEntry(income({}), l))
      .run((l) => createEntry(expense({ ...credit, amount: 90000, repeat: 'installments', installments: 3, person: 'tati', tag: 'Casa nova' }), l))
      .run((l) => createEntry(expense({ amount: 200000, nature: 'fixed', categoryId: 'exp-moradia' }), l));
    const report = buildReport(sim.ledger, '2026-09', 3);
    expect(report.expense).toBe(290000);
    expect(report.categories.map((c) => c.amount)).toEqual([200000, 90000]);
    expect(report.people.gui.expense + report.people.tati.expense).toBe(report.expense);
    expect(report.rows[0]).toMatchObject({ fixed: 200000, variable: 30000, card: 30000 });
    expect(report.tags).toEqual([{ tag: 'Casa nova', amount: 90000 }]);
  });
  it('sugere só o que ainda dá para reduzir', () => {
    const lazer = { categoryId: 'exp-lazer' };
    const sim = new Sim()
      .run((l) => createEntry(expense({ ...lazer, date: '2026-06-10', amount: 4000 }), l))
      .run((l) => createEntry(expense({ ...lazer, amount: 9000 }), l))
      .run((l) => createEntry(expense({ ...lazer, amount: 5000, settled: true, settledOn: '2026-07-01' }), l))
      .run((l) => createEntry(expense({ amount: 80000 }), l));
    expect(findAdjustments(sim.ledger, '2026-07')).toMatchObject([{ amount: 9000, average: 4000 }]);
  });
});

describe('cadastros arquivados', () => {
  const account: Account = { id: 'c', name: 'Itaú', institution: '', type: 'checking', person: 'gui', active: true };
  const pets: Category = { id: 'k', kind: 'expense', name: 'Pets', icon: 'dots', adjustable: true, active: true };
  /** Um ano de histórico em cada cadastro, depois tudo arquivado. */
  const world = () => {
    const sim = new Sim('2026-07-10', { accounts: [account], categories: [pets], goals: [goal] });
    sim.run((l) => createEntry(expense({ ...credit, categoryId: 'k', repeat: 'installments', installments: 3, amount: 90000 }), l));
    sim.run((l) => createEntry(expense({ description: 'Ração', categoryId: 'k', accountId: 'c', repeat: 'recurring', settled: true, settledOn: '2026-07-10' }), l));
    sim.run((l) => createEntry(income({ accountId: 'c', settled: true, settledOn: '2026-07-10', amount: 500000 }), l));
    sim.run((l) => payInvoice(l.invoice('nu', '2026-07')!, 10000, '2026-07-10', 'c', l.today));
    sim.run((l) => contribute(goal, { amount: 5000, date: '2026-07-10', month: '2026-07', person: 'gui' }, l));
    const before = sim.ledger;
    sim.db = {
      ...sim.db, cards: sim.db.cards.map((c) => setArchived(c, true)), accounts: [setArchived(account, true)],
      categories: [setArchived(pets, true)], goals: [setArchived(goal, true)],
    };
    return { sim, before };
  };
  it('nenhum número do histórico muda', () => {
    const { sim, before } = world();
    for (const m of ['2026-06', '2026-07', '2026-08', '2026-09', '2027-01']) {
      expect(sim.ledger.summary(m)).toEqual(before.summary(m));
      expect(sim.ledger.occurrences(m)).toEqual(before.occurrences(m));
      expect(sim.ledger.accountFlow('c', m)).toEqual(before.accountFlow('c', m));
      const { card: _a, ...now } = sim.ledger.invoice('nu', m)!;
      const { card: _b, ...then } = before.invoice('nu', m)!;
      expect(now).toEqual(then);
    }
    expect(sim.ledger.goalBalance(sim.db.goals[0])).toBe(before.goalBalance(goal));
    expect(sim.ledger.category('k')!.name).toBe('Pets');
  });
  it('não servem para lançamento novo, nem para trocar um existente', () => {
    const { sim } = world();
    const l = sim.ledger;
    const wrong = { cardId: { ...credit }, accountId: { accountId: 'c' }, categoryId: { categoryId: 'k' } };
    for (const [field, patch] of Object.entries(wrong)) {
      expect(Object.keys(validateDraft(expense(patch), l))).toEqual([field]);
      expect(() => createEntry(expense(patch), l)).toThrow(/arquivad/);
    }
    expect(() => createEntry(income({ accountId: 'c' }), l)).toThrow(/arquivada/);
    sim.run((x) => createEntry(expense({ description: 'Outra' }), x));
    const other = sim.ledger.expenses('2026-07').find((o) => o.description === 'Outra')!;
    for (const patch of Object.values(wrong)) {
      expect(() => updateEntry(other, { ...draftFrom(other), ...patch }, 'one', sim.ledger)).toThrow(/arquivad/);
    }
  });
  it('o lançamento que já usava continua editável, pagável e quitável', () => {
    const { sim } = world();
    const food = () => sim.ledger.expenses('2026-08').find((o) => o.description === 'Ração')!;
    sim.run((l) => updateEntry(food(), { ...draftFrom(food()), amount: 7777 }, 'following', l));
    expect(food()).toMatchObject({ amount: 7777, accountId: 'c', categoryId: 'k' });
    sim.run((l) => payInvoice(l.invoice('nu', '2026-07')!, 20000, '2026-07-10', null, l.today));
    expect(sim.ledger.invoice('nu', '2026-07')!.status).toBe('paid');
  });
  it('meta arquivada não recebe, mas deixa retirar', () => {
    const { sim } = world();
    const move = (amount: number) => contribute(sim.db.goals[0], { amount, date: '2026-07-10', month: null, person: 'gui' }, sim.ledger);
    expect(() => move(1)).toThrow(/arquivada/);
    expect(move(-1)).toHaveLength(1);
  });
  it('avisa quantas repetições ainda usam o cadastro', () => {
    const { sim } = world();
    expect([sim.ledger.ongoing('cardId', 'nu'), sim.ledger.ongoing('accountId', 'c'), sim.ledger.ongoing('categoryId', 'k')]).toEqual([1, 1, 2]);
    expect(new Ledger(sim.db, '2027-07-10').ongoing('cardId', 'nu')).toBe(0);
  });
});
