import {
  compareBySuccessRate,
  SortOrder,
  successRate,
  windowStart,
} from './stats.rules';

describe('successRate', () => {
  it.each([
    [0, 0, null],
    [4, 0, 0],
    [4, 1, 0.25],
    [3, 3, 1],
  ])('пытались %i, сдали %i → %s', (attempted, succeeded, expected) => {
    expect(successRate(attempted, succeeded)).toBe(expected);
  });
});

describe('windowStart', () => {
  it('отступает на заданное число суток', () => {
    const now = new Date('2026-12-10T12:00:00Z');
    expect(windowStart(now, 7).toISOString()).toBe('2026-12-03T12:00:00.000Z');
  });
});

describe('compareBySuccessRate', () => {
  const row = (
    exerciseId: string,
    rate: number | null,
    attemptedUsers = 1,
  ) => ({ exerciseId, successRate: rate, attemptedUsers });
  const ids = (rows: ReturnType<typeof row>[], order: SortOrder) =>
    [...rows].sort(compareBySuccessRate(order)).map((r) => r.exerciseId);

  const rows = [
    row('easy', 0.9),
    row('none', null, 0),
    row('hard', 0.1),
    row('mid', 0.5),
  ];

  it('asc: сначала самые трудные', () => {
    expect(ids(rows, SortOrder.asc)).toEqual(['hard', 'mid', 'easy', 'none']);
  });

  it('desc: сначала самые лёгкие', () => {
    expect(ids(rows, SortOrder.desc)).toEqual(['easy', 'mid', 'hard', 'none']);
  });

  it('задания без попыток всегда в конце, в любом порядке', () => {
    expect(ids(rows, SortOrder.asc).at(-1)).toBe('none');
    expect(ids(rows, SortOrder.desc).at(-1)).toBe('none');
  });

  it('при равной доле выше то, где пыталось больше людей', () => {
    const tied = [row('few', 0.5, 2), row('many', 0.5, 20)];
    expect(ids(tied, SortOrder.asc)).toEqual(['many', 'few']);
    expect(ids(tied, SortOrder.desc)).toEqual(['many', 'few']);
  });

  it('при полном равенстве порядок задаёт id', () => {
    const tied = [row('b', 0.5, 3), row('a', 0.5, 3)];
    expect(ids(tied, SortOrder.asc)).toEqual(['a', 'b']);
  });
});
