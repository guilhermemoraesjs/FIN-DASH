import { afterEach, describe, expect, it, vi } from 'vitest';
import { contribute, createEntry, payInvoice, setSettled } from '../src/domain/commands';
import { addDays, daysBetween, lateLabel, longDay, today } from '../src/domain/dates';
import { sumBy } from '../src/domain/money';
import { agenda, alerts, health, incoming, people, pendingOf } from '../src/domain/today';
import { card, expense, fullDatabase, goal, income, Sim } from './helpers';

const names = (bills: { type: string; id: string }[]) =>
  bills.map((b: any) => (b.type === 'invoice' ? `fatura ${b.invoice.month}` : b.occurrence.description));
const add = (sim: Sim, ...drafts: ReturnType<typeof expense>[]) => {
  for (const d of drafts) sim.run((l) => createEntry(d, l));
  return sim;
};
const bill = (description: string, date: string, over = {}) => expense({ description, date, ...over });
const credit = { method: 'credit', cardId: 'nu' } as const;

describe('dia de Brasília', () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each(['America/Sao_Paulo', 'Europe/Lisbon', 'Asia/Tokyo', 'America/Los_Angeles', 'UTC'])('aparelho em %s', (tz) => {
    vi.stubEnv('TZ', tz);
    expect(today(new Date('2027-02-01T02:59:59Z'))).toBe('2027-01-31');
    expect(today(new Date('2027-02-01T03:00:00Z'))).toBe('2027-02-01');
    expect(today(new Date('2028-01-01T02:30:00Z'))).toBe('2027-12-31');
  });
  it('soma dias atravessando mês, ano, fevereiro e horário de verão', () => {
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(daysBetween('2027-12-30', '2028-01-02')).toBe(3);
    vi.stubEnv('TZ', 'America/New_York');
    expect(addDays('2027-03-14', 1)).toBe('2027-03-15');
    expect(daysBetween('2027-03-13', '2027-03-15')).toBe(2);
  });
  it('escreve o dia e o atraso', () => {
    expect(longDay('2027-01-15')).toBe('Sexta-feira, 15 de janeiro');
    expect(lateLabel('2027-01-14', '2027-01-15')).toBe('Venceu ontem');
    expect(lateLabel('2026-12-31', '2027-01-03')).toBe('Há 3 dias');
  });
});

describe('agenda', () => {
  it('separa atrasadas, hoje e amanhã; a paga continua no dia, por último', () => {
    const sim = add(new Sim('2026-07-10'), bill('Velha', '2026-07-05'), bill('Ontem', '2026-07-09'), bill('Ontem paga', '2026-07-09', { settled: true, settledOn: '2026-07-09' }),
      bill('Paga', '2026-07-10', { settled: true, settledOn: '2026-07-10' }), bill('Hoje', '2026-07-10'), bill('Amanhã', '2026-07-11'), bill('Depois', '2026-07-12'));
    const a = agenda(sim.ledger);
    expect(names(a.late)).toEqual(['Velha', 'Ontem']);
    expect(names(a.today)).toEqual(['Hoje', 'Paga']);
    expect(names(a.tomorrow)).toEqual(['Amanhã']);
    expect(a.due).toBe(30000);
    expect(a.lateBefore).toBe(0);
  });

  it('virada do mês e do ano: amanhã vem do mês seguinte e a pendente vira atrasada', () => {
    const sim = add(new Sim('2026-12-31'), bill('Aluguel', '2026-12-31', { repeat: 'recurring' }), bill('Ano novo', '2027-01-01'));
    expect(names(agenda(sim.ledger).today)).toEqual(['Aluguel']);
    expect(names(agenda(sim.ledger).tomorrow)).toEqual(['Ano novo']);
    expect(health(sim.ledger).expensePlanned).toBe(10000);
    sim.today = '2027-01-01';
    const a = agenda(sim.ledger);
    expect(names(a.late)).toEqual(['Aluguel']);
    expect(names(a.today)).toEqual(['Ano novo']);
    expect(a.lateBefore).toBe(10000);
    // O atraso de dezembro não entra na conta de janeiro, que já tem o próprio aluguel.
    expect(health(sim.ledger)).toMatchObject({ month: '2027-01', expensePlanned: 20000 });
  });

  it('atrasada de meses atrás fica até ser paga, uma vez por mês da recorrência', () => {
    const sim = add(new Sim('2026-05-01'), bill('Internet', '2026-05-07', { repeat: 'recurring' }));
    sim.today = '2026-07-10';
    expect(agenda(sim.ledger).late.map((b) => b.date)).toEqual(['2026-05-07', '2026-06-07', '2026-07-07']);
    const may = agenda(sim.ledger).late[0];
    sim.run(() => setSettled((may as any).occurrence, true, '2026-07-10'));
    expect(agenda(sim.ledger).late.map((b) => b.date)).toEqual(['2026-06-07', '2026-07-07']);
    expect(agenda(sim.ledger).lateBefore).toBe(10000);
  });

  it('parcelas: só a do dia, com número certo, e nunca o total da compra', () => {
    const sim = add(new Sim('2026-08-10'), bill('Sofá', '2026-07-10', { repeat: 'installments', installments: 3, amount: 90000 }));
    const a = agenda(sim.ledger);
    expect([...a.late, ...a.today].map((b: any) => [b.date, b.amount, b.occurrence.installment.number])).toEqual([['2026-07-10', 30000, 1], ['2026-08-10', 30000, 2]]);
  });

  it('cartão: a compra só aparece dentro da fatura, no vencimento', () => {
    const sim = add(new Sim('2026-07-10'), bill('Compra', '2026-07-10', credit), bill('Parcelada', '2026-07-10', { ...credit, repeat: 'installments', installments: 2, amount: 40000 }));
    expect(names(agenda(sim.ledger).today)).toEqual([]);
    for (const [day, group] of [['2026-07-21', 'tomorrow'], ['2026-07-22', 'today'], ['2026-07-23', 'late']] as const) {
      sim.today = day;
      const a = agenda(sim.ledger);
      expect(names(a[group])).toEqual(['fatura 2026-07']);
      expect(pendingOf(a[group])).toBe(30000);
      expect(a.late.length + a.today.length + a.tomorrow.length).toBe(1);
    }
  });

  it('fatura paga em parte: conta só o que falta, e quitar não cria despesa', () => {
    const sim = add(new Sim('2026-07-10'), bill('Compra', '2026-07-10', credit));
    sim.today = '2026-07-22';
    const pay = (amount: number) => sim.run((l) => payInvoice(l.invoice('nu', '2026-07')!, amount, sim.today, null, sim.today));
    pay(4000);
    expect(agenda(sim.ledger).due).toBe(6000);
    expect(health(sim.ledger)).toMatchObject({ expensePlanned: 10000, expensePaid: 4000, expensePending: 6000 });
    sim.today = '2026-07-23';
    expect(agenda(sim.ledger).due).toBe(6000);
    pay(6000);
    expect(agenda(sim.ledger)).toMatchObject({ late: [], due: 0 });
    expect(health(sim.ledger)).toMatchObject({ expensePlanned: 10000, expensePaid: 10000, expensePending: 0 });
  });
});

describe('mês atual', () => {
  it('disponível = recebido − pago − guardado − a pagar', () => {
    const sim = add(new Sim('2026-07-10', { goals: [goal] }), income({ settled: true, settledOn: '2026-07-05', amount: 560000 }), income({ amount: 330000, date: '2026-07-20' }),
      bill('Pago', '2026-07-05', { amount: 485000, settled: true, settledOn: '2026-07-05' }), bill('Falta', '2026-07-20', { amount: 355000 }));
    expect(health(sim.ledger)).toMatchObject({ incomeReceived: 560000, realized: 75000, projected: 50000, free: -280000 });
    sim.run((l) => contribute(goal, { amount: 10000, date: '2026-07-10', month: '2026-07', person: 'gui' }, l));
    sim.run((l) => contribute(goal, { amount: 7000, date: '2026-07-10', month: null, person: 'tati' }, l));
    expect(health(sim.ledger).free).toBe(-290000);
    // Retirar devolve o dinheiro ao disponível.
    sim.run((l) => contribute(goal, { amount: -4000, date: '2026-07-10', month: null, person: 'gui' }, l));
    expect(health(sim.ledger)).toMatchObject({ saved: 6000, free: -286000 });
    sim.today = '2026-08-01';
    expect(health(sim.ledger).saved).toBe(0);
    sim.today = '2026-07-10';
    // Fora do orçamento do mês não aparece em nenhum dos dois lugares.
    expect(people(sim.ledger)).toMatchObject({ gui: { saved: 6000 }, tati: { saved: 0 } });
  });

  it('pessoas: cada compra da fatura com seu responsável, e a soma fecha com o mês', () => {
    const sim = add(new Sim('2026-07-10'), bill('Dele', '2026-07-10', { ...credit, amount: 10001 }), bill('Dela', '2026-07-10', { ...credit, amount: 20002, person: 'tati' }), bill('Pix dela', '2026-07-12', { person: 'tati' }));
    sim.run((l) => payInvoice(l.invoice('nu', '2026-07')!, 10000, sim.today, null, sim.today));
    const { gui, tati } = people(sim.ledger);
    expect([gui.expense, tati.expense]).toEqual([10001, 30002]);
    expect([gui.pending, tati.pending]).toEqual([6668, 23335]);
    expect(gui.pending + tati.pending).toBe(health(sim.ledger).expensePending);
  });

  it('com todos os tipos de registro, em qualquer dia, as partes somam o total', () => {
    const base = fullDatabase();
    for (let day = '2026-06-25'; day < '2027-01-10'; day = addDays(day, 1)) {
      const sim = new Sim(day, base);
      const [h, p, a] = [health(sim.ledger), people(sim.ledger), agenda(sim.ledger)];
      const both = (key: keyof typeof p.gui) => p.gui[key] + p.tati[key];
      expect([both('income'), both('expense'), both('pending'), both('saved')]).toEqual([h.incomePlanned, h.expensePlanned, h.expensePending, h.saved]);
      const { essential, other } = sim.ledger.needs(h.month);
      expect([essential.planned + other.planned, essential.pending + other.pending]).toEqual([h.expensePlanned, h.expensePending]);
      const ids = [...a.late, ...a.today, ...a.tomorrow].map((b) => b.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(alerts(sim.ledger).length).toBeLessThanOrEqual(3);
    }
  });
});

describe('próximas entradas', () => {
  it('15 dias à frente, atrasadas à parte e mês seguinte fora da soma', () => {
    const sim = add(new Sim('2026-07-20'), income({ description: 'Passou', date: '2026-07-15' }), income({ description: 'Hoje recebida', date: '2026-07-20', settled: true, settledOn: '2026-07-20' }),
      income({ description: 'Dia 30', date: '2026-07-30' }), income({ description: 'Agosto', date: '2026-08-04' }), income({ description: 'Longe', date: '2026-08-05' }));
    const i = incoming(sim.ledger);
    expect([i.late, i.month, i.following].map((l) => l.map((o) => o.description))).toEqual([['Passou'], ['Hoje recebida', 'Dia 30'], ['Agosto']]);
    sim.today = '2026-07-10';
    expect(incoming(sim.ledger).later).toBe(500000);
  });
  it('as partes somam o que falta receber no mês', () => {
    const sim = add(new Sim('2026-07-10'), ...['01', '09', '10', '25', '26', '31'].map((d) => income({ date: `2026-07-${d}` })));
    const i = incoming(sim.ledger);
    expect(sumBy([...i.late, ...i.month], (o) => o.amount) + i.later).toBe(health(sim.ledger).incomePending);
  });
});

describe('alertas', () => {
  const ids = (sim: Sim) => alerts(sim.ledger).map((a) => a.id);
  const rich = () => add(new Sim('2026-07-10'), income({ settled: true, settledOn: '2026-07-05' }));
  it('nada a avisar quando está tudo tranquilo, nem sobre o que a agenda já mostra', () => {
    expect(ids(new Sim())).toEqual([]);
    expect(ids(add(rich(), bill('Atrasada', '2026-07-01'), bill('Hoje', '2026-07-10'), bill('Amanhã', '2026-07-11'), bill('Dia 16', '2026-07-16')))).toEqual([]);
  });
  it('vencimento de 2 a 5 dias; paga não avisa', () => {
    expect(ids(add(rich(), bill('Luz', '2026-07-12')))).toEqual(['bills']);
    expect(alerts(add(rich(), bill('Luz', '2026-07-15')).ledger)[0].title).toBe('Luz vence em 5 dias');
    expect(ids(add(rich(), bill('Luz', '2026-07-12', { settled: true, settledOn: '2026-07-10' })))).toEqual([]);
  });
  it('fatura próxima abre a fatura certa', () => {
    const sim = add(new Sim('2026-07-10'), income({ settled: true, settledOn: '2026-07-05' }), bill('Compra', '2026-07-10', credit));
    sim.today = '2026-07-18';
    expect(alerts(sim.ledger)).toEqual([expect.objectContaining({ id: 'invoice', title: `Fatura ${card.name} vence em 4 dias`, href: '#/cartoes/nu/2026-07' })]);
  });
  it('três contas no mesmo dia viram um aviso só, inclusive no mês seguinte', () => {
    const three = (date: string) => ['A', 'B', 'C'].map((n) => bill(n, date));
    expect(ids(add(rich(), ...three('2026-07-13')))).toEqual(['busy']);
    expect(ids(add(rich(), ...three('2026-07-20')))).toEqual(['busy']);
    expect(ids(add(rich(), ...three('2026-07-21')))).toEqual([]);
    const sim = add(new Sim('2026-07-28'), income({ date: '2026-07-05', settled: true, settledOn: '2026-07-05' }), ...three('2026-08-03'));
    expect(alerts(sim.ledger)[0]).toMatchObject({ id: 'busy', href: '#/planejamento/calendario/2026-08-03' });
  });
  it('saldo previsto negativo substitui o aviso de renda comprometida', () => {
    expect(ids(add(rich(), bill('Grande', '2026-07-30', { amount: 430000 })))).toEqual(['commitment']);
    expect(ids(add(rich(), bill('Grande', '2026-07-30', { amount: 600000 })))[0]).toBe('negative');
    expect(ids(add(rich(), bill('Grande', '2026-07-30', { amount: 420000 })))).toEqual([]);
  });
  it('renda extra só quando está bem atrás do ritmo do mês', () => {
    const sim = rich();
    sim.db.plans = [{ id: '2026-07', goal: 100000, split: 'value', uber: null, shifts: null, uberDays: 0, shiftCount: 0, shiftValue: null }];
    sim.today = '2026-07-05';
    expect(ids(sim)).toEqual([]);
    sim.today = '2026-07-20';
    expect(ids(sim)).toEqual(['extra']);
    add(sim, income({ categoryId: 'inc-uber', amount: 60000, date: '2026-07-10', settled: true, settledOn: '2026-07-10' }));
    expect(ids(sim)).toEqual([]);
  });
  it('no máximo três, começando pelo mais importante', () => {
    const sim = add(new Sim('2026-07-10'), bill('Compra', '2026-07-10', credit), bill('Dia 20', '2026-07-20'), ...['A', 'B', 'C'].map((n) => bill(n, '2026-07-23')));
    sim.today = '2026-07-18';
    expect(ids(sim)).toEqual(['negative', 'invoice', 'busy']);
  });
});
