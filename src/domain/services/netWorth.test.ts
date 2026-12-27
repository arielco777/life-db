import { changes, isAsset, netWorthByMonth, netWorthOf } from './netWorth';

describe('net worth (NET-1)', () => {
  it('adds positive balances to assets and negative ones to owed', () => {
    expect(netWorthOf([320418, -124050, 6919582, 0])).toEqual({
      netWorth: 320418 + 6919582 - 124050,
      assets: 320418 + 6919582,
      owed: 124050,
    });
  });

  it('a debt in credit is an asset', () => {
    expect(isAsset({ kind: 'credit_card' }, 500)).toBe(true);
    expect(isAsset({ kind: 'loan' }, -500)).toBe(false);
    expect(isAsset({ kind: 'loan' }, 0)).toBe(false);
    expect(isAsset({ kind: 'savings' }, -5)).toBe(true);
  });
});

describe('netWorthByMonth (NET-3)', () => {
  const accounts = [
    { id: 'chk', openingDate: '2026-09-15' },
    { id: 'loan', openingDate: '2026-11-01' },
  ];
  const ends = [
    { accountId: 'chk', month: '2026-09', balance: 100000 },
    { accountId: 'chk', month: '2026-10', balance: 120000 },
    { accountId: 'chk', month: '2026-11', balance: 90000 },
    { accountId: 'loan', month: '2026-11', balance: -500000 },
    { accountId: 'chk', month: '2026-12', balance: 1 }, // the current month comes from today
    { accountId: 'gone', month: '2026-10', balance: 999 },
  ];

  it('starts at the first account’s month, counts accounts from their month, ends with today', () => {
    const now = new Map([
      ['chk', 95000],
      ['loan', -480000],
    ]);
    expect(netWorthByMonth(accounts, ends, '2026-12-27', now)).toEqual([
      { month: '2026-09', netWorth: 100000, assets: 100000, owed: 0 },
      { month: '2026-10', netWorth: 120000, assets: 120000, owed: 0 },
      { month: '2026-11', netWorth: -410000, assets: 90000, owed: 500000 },
      { month: '2026-12', netWorth: -385000, assets: 95000, owed: 480000 },
    ]);
  });

  it('is empty with no accounts', () => {
    expect(netWorthByMonth([], ends, '2026-12-27', new Map())).toEqual([]);
  });
});

describe('changes (NET-2)', () => {
  const point = (month: string, netWorth: number) => ({ month, netWorth, assets: 0, owed: 0 });

  it('compares with last month and 12 months ago', () => {
    const series = Array.from({ length: 14 }, (_, i) => point(`m${i}`, i * 100));
    expect(changes(series)).toEqual({ month: 100, year: 1200 });
  });

  it('with a short history, the year compares with the first point', () => {
    expect(changes([point('a', 500), point('b', 800), point('c', 700)])).toEqual({ month: -100, year: 200 });
    expect(changes([point('a', 500)])).toEqual({ month: 0, year: 0 });
    expect(changes([])).toBeNull();
  });
});
