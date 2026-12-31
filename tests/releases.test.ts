import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compareVersions, CURRENT, hasNews, newerVersion, publishingProblems, releaseProblems, RELEASES, type Release } from '../src/domain/releases';

const release = (version: string, date: string | null = '2027-01-01', over: Partial<Release> = {}): Release =>
  ({ version, date, title: 'Título', news: ['Algo novo'], improvements: [], fixes: [], ...over });
const list = [release('1.1', null), release('1.0')];

it('a lista do app está pronta para publicar e bate com o package.json', () => {
  expect(releaseProblems(RELEASES)).toEqual([]);
  for (const file of ['package.json', 'package-lock.json']) {
    expect(JSON.parse(readFileSync(file, 'utf8')).version).toBe(`${CURRENT.version}.0`);
  }
});

describe('histórico', () => {
  it('1.10 vem depois de 1.9', () => {
    expect(compareVersions('1.10', '1.9')).toBeGreaterThan(0);
    expect(compareVersions('2.0', '1.12')).toBeGreaterThan(0);
  });
  it.each<[string, Release[]]>([
    ['vazia', []], ['fora de ordem', [release('1.0', null), release('1.1')]], ['repetida', [release('1.0', null), release('1.0')]],
    ['sem mudanças', [release('1.0', null, { news: [] })]],
    ['número estranho', [release('v1', null)]], ['data estranha', [release('1.0', '01/01/2027')]],
  ])('recusa lista %s', (_name, bad) => expect(releaseProblems(bad)).not.toEqual([]));
  it('o que já foi publicado não some nem muda; só ganha a data', () => {
    const published = [release('1.0', null)];
    expect(publishingProblems(published, list, true)).toEqual([]);
    expect(publishingProblems(published, [release('1.1', null)], true)).toHaveLength(1);
    expect(publishingProblems(published, [release('1.1', null), release('1.0', '2027-01-01', { title: 'Outro' })], true)).toHaveLength(1);
  });
  it('só publica depois que a anterior tiver a data em que foi ao ar', () => {
    const next = [release('1.1', null), release('1.0', null)];
    expect(releaseProblems(next)).toEqual([]);
    expect(publishingProblems([release('1.0', null)], next, true)).toHaveLength(1);
  });
  it('app alterado exige número novo; documentação, não', () => {
    const published = [release('1.0', null)];
    expect(publishingProblems(published, published, true)).toHaveLength(1);
    expect(publishingProblems(published, published, false)).toEqual([]);
    expect(publishingProblems([], published, true)).toEqual([]);
  });
});

describe('anúncio', () => {
  it('só em produção, e só enquanto a pessoa não viu', () => {
    expect(hasNews('production', '1.1', '1.0')).toBe(true);
    expect(hasNews('production', '1.1', null)).toBe(true);
    expect(hasNews('production', '1.1', '1.1')).toBe(false);
    expect(hasNews('preview', '1.1', '1.0')).toBe(false);
    expect(hasNews('development', '1.1', null)).toBe(false);
  });
  it('versão nova só quando o site publicado diz', () => {
    const published = { version: '1.2', stage: 'production' };
    expect(newerVersion('production', '1.1', published)).toBe('1.2');
    expect(newerVersion('production', '1.2', published)).toBeNull();
    expect(newerVersion('production', '1.1', { ...published, stage: 'preview' })).toBeNull();
    expect(newerVersion('preview', '1.1', published)).toBeNull();
    for (const bad of [null, {}, 'x', { version: 5, stage: 'production' }]) expect(newerVersion('production', '1.1', bad)).toBeNull();
  });
});
