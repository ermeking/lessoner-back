import { LessonState } from '../access/access.rules';
import {
  isCodeTooLarge,
  isConsistentResult,
  isLessonDone,
  isValidHintLevel,
  MAX_CODE_BYTES,
  nextLessonOf,
  pickContinueLesson,
  progressPercent,
} from './learning.rules';

describe('isCodeTooLarge (DOMAIN 6: 50 КБ)', () => {
  it.each([
    ['пустой код', '', false],
    ['ровно 50 КБ', 'a'.repeat(MAX_CODE_BYTES), false],
    ['на байт больше', 'a'.repeat(MAX_CODE_BYTES + 1), true],
    // The limit is in bytes, not characters: one Cyrillic letter is two bytes in UTF-8.
    ['25 КБ кириллицы — ровно предел', 'я'.repeat(MAX_CODE_BYTES / 2), false],
    ['кириллица на букву больше', 'я'.repeat(MAX_CODE_BYTES / 2 + 1), true],
  ])('%s', (_, code, expected) => {
    expect(isCodeTooLarge(code)).toBe(expected);
  });
});

describe('isConsistentResult', () => {
  it.each([
    [0, 0, true],
    [3, 5, true],
    [5, 5, true],
    [6, 5, false],
  ])('прошло %i из %i → %s', (passed, total, expected) => {
    expect(isConsistentResult(passed, total)).toBe(expected);
  });
});

describe('isLessonDone (DOMAIN 5.3.4)', () => {
  const ids = ['e1', 'e2', 'e3'];

  it.each([
    ['пройдены все задания', ids, ['e1', 'e2', 'e3'], false, true],
    ['не пройдено одно задание', ids, ['e1', 'e3'], false, false],
    ['не пройдено ни одного', ids, [], false, false],
    ['лишние пройденные не мешают', ['e1'], ['e1', 'zzz'], false, true],
    ['кнопка «прочитан» не заменяет задания', ids, ['e1'], true, false],
    ['даже все не пройдены, кнопка не помогает', ids, [], true, false],
    ['урок без заданий завершается кнопкой', [], [], true, true],
    ['урок без заданий без кнопки не завершён', [], [], false, false],
  ])('%s', (_, exerciseIds, passed, markedRead, expected) => {
    expect(
      isLessonDone({
        exerciseIds,
        passedExerciseIds: new Set(passed),
        markedRead,
      }),
    ).toBe(expected);
  });
});

describe('isValidHintLevel', () => {
  it.each([
    [1, 3, true],
    [3, 3, true],
    [4, 3, false],
    [0, 3, false],
    [-1, 3, false],
    [1.5, 3, false],
    [1, 0, false],
  ])('уровень %s из %s подсказок → %s', (level, count, expected) => {
    expect(isValidHintLevel(level, count)).toBe(expected);
  });
});

describe('progressPercent', () => {
  it.each([
    [0, 0, 0],
    [0, 10, 0],
    [1, 3, 33],
    [2, 3, 67],
    [10, 10, 100],
    [11, 10, 100],
  ])('%i из %i → %i%%', (completed, total, expected) => {
    expect(progressPercent(completed, total)).toBe(expected);
  });
});

describe('pickContinueLesson', () => {
  const lessons = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const states = (entries: [string, LessonState][]) => new Map(entries);

  it('берёт первый доступный урок по порядку курса', () => {
    const picked = pickContinueLesson(
      lessons,
      states([
        ['a', LessonState.COMPLETED],
        ['b', LessonState.AVAILABLE],
        ['c', LessonState.LOCKED],
      ]),
    );
    expect(picked?.id).toBe('b');
  });

  it('урок платного курса без доступа не предлагается', () => {
    const picked = pickContinueLesson(
      lessons,
      states([
        ['a', LessonState.COMPLETED],
        ['b', LessonState.NO_ACCESS],
        ['c', LessonState.LOCKED],
      ]),
    );
    expect(picked).toBeNull();
  });

  it('если всё пройдено, продолжать нечего', () => {
    const picked = pickContinueLesson(
      lessons,
      states(lessons.map((l) => [l.id, LessonState.COMPLETED])),
    );
    expect(picked).toBeNull();
  });
});

describe('nextLessonOf', () => {
  const lessons = ['a', 'b', 'c'];
  it.each([
    [0, 'b'],
    [1, 'c'],
    [2, null],
  ])('после урока %i идёт %s', (index, expected) => {
    expect(nextLessonOf(lessons, index)).toBe(expected);
  });
});
