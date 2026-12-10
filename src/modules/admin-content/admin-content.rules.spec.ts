import type {
  CourseAccess,
  TranslationStatus,
} from '../../generated/prisma/client.js';
import {
  canTransition,
  resolveCoursePricing,
  validateOrder,
  validateTranslationInput,
} from './admin-content.rules';
import { ContentEntity } from './content-entity';

describe('canTransition: статусы перевода (DOMAIN, раздел 3)', () => {
  const statuses: TranslationStatus[] = ['DRAFT', 'REVIEW', 'PUBLISHED'];

  it.each<[TranslationStatus, TranslationStatus, boolean]>([
    ['DRAFT', 'REVIEW', true],
    ['REVIEW', 'PUBLISHED', true],
    ['PUBLISHED', 'DRAFT', true],
    ['DRAFT', 'PUBLISHED', false],
    ['REVIEW', 'DRAFT', false],
    ['PUBLISHED', 'REVIEW', false],
  ])('%s → %s: %s', (from, to, allowed) => {
    expect(canTransition(from, to)).toBe(allowed);
  });

  it.each(statuses)('%s → %s (тот же статус) запрещён', (status) => {
    expect(canTransition(status, status)).toBe(false);
  });

  it('разрешено ровно три перехода из девяти возможных', () => {
    const allowed = statuses.flatMap((from) =>
      statuses.filter((to) => canTransition(from, to)),
    );
    expect(allowed).toHaveLength(3);
  });
});

describe('resolveCoursePricing: цена и доступ (DOMAIN, раздел 2)', () => {
  const free = { access: 'FREE' as CourseAccess, price: 0 };
  const paid = { access: 'PAID' as CourseAccess, price: 100 };

  it.each([
    ['бесплатный курс остаётся бесплатным', free, {}, free],
    ['платный остаётся платным', paid, {}, paid],
    [
      'смена цены платного курса',
      paid,
      { price: 150 },
      { ...paid, price: 150 },
    ],
    [
      'FREE → PAID с ценой',
      free,
      { access: 'PAID' as const, price: 100 },
      paid,
    ],
    [
      'PAID → FREE без цены обнуляет цену',
      paid,
      { access: 'FREE' as const },
      free,
    ],
    [
      'PAID → FREE с явным нулём',
      paid,
      { access: 'FREE' as const, price: 0 },
      free,
    ],
  ])('%s', (_name, current, change, expected) => {
    expect(resolveCoursePricing(current, change)).toEqual({
      ok: true,
      pricing: expected,
    });
  });

  it.each([
    ['FREE с ненулевой ценой', free, { price: 50 }, 'zeroForFree'],
    [
      'PAID → FREE, но цена задана',
      paid,
      { access: 'FREE' as const, price: 100 },
      'zeroForFree',
    ],
    [
      'FREE → PAID без цены',
      free,
      { access: 'PAID' as const },
      'positiveForPaid',
    ],
    [
      'FREE → PAID с нулевой ценой',
      free,
      { access: 'PAID' as const, price: 0 },
      'positiveForPaid',
    ],
    ['PAID с нулевой ценой', paid, { price: 0 }, 'positiveForPaid'],
  ])('%s — ошибка %s', (_name, current, change, rule) => {
    expect(resolveCoursePricing(current, change)).toEqual({
      ok: false,
      violations: [{ field: 'price', rule }],
    });
  });
});

describe('validateTranslationInput: состав перевода по сущностям', () => {
  const full = {
    title: 'T',
    description: 'D',
    shortDescription: 'S',
    body: 'B',
    statement: 'ST',
    hints: ['1', '2', '3'],
  };

  it.each<[ContentEntity, Record<string, unknown>]>([
    [ContentEntity.tracks, { title: 'T', description: 'D' }],
    [
      ContentEntity.courses,
      { title: 'T', shortDescription: 'S', description: 'D' },
    ],
    [ContentEntity.modules, { title: 'T' }],
    [ContentEntity.lessons, { title: 'T', body: 'B' }],
    [
      ContentEntity.exercises,
      { title: 'T', statement: 'ST', hints: ['1', '2', '3'] },
    ],
  ])('%s: ровно свои поля — верно', (entity, input) => {
    expect(validateTranslationInput(entity, input)).toEqual([]);
  });

  it.each(Object.values(ContentEntity))(
    '%s: полный набор всех полей даёт ошибки только по чужим',
    (entity) => {
      const violations = validateTranslationInput(entity, full);
      expect(violations.every((v) => v.rule === 'notAllowed')).toBe(true);
      if (entity === ContentEntity.tracks) {
        expect(violations.map((v) => v.field).sort()).toEqual(
          ['body', 'hints', 'shortDescription', 'statement'].sort(),
        );
      }
    },
  );

  it('урок без текста: body обязателен', () => {
    expect(
      validateTranslationInput(ContentEntity.lessons, { title: 'T' }),
    ).toEqual([{ field: 'body', rule: 'required' }]);
  });

  it('курс без краткого описания', () => {
    expect(
      validateTranslationInput(ContentEntity.courses, {
        title: 'T',
        description: 'D',
      }),
    ).toEqual([{ field: 'shortDescription', rule: 'required' }]);
  });

  it.each([[[]], [['1']], [['1', '2']], [['1', '2', '3', '4']]])(
    'у задания подсказок ровно три: %j — ошибка',
    (hints) => {
      expect(
        validateTranslationInput(ContentEntity.exercises, {
          title: 'T',
          statement: 'ST',
          hints,
        }),
      ).toEqual([{ field: 'hints', rule: 'exactlyThree' }]);
    },
  );
});

describe('validateOrder: новый порядок — перестановка текущих', () => {
  const current = ['a', 'b', 'c'];

  it('перестановка допустима', () => {
    expect(validateOrder(current, ['c', 'a', 'b'])).toEqual([]);
  });

  it('тот же порядок допустим', () => {
    expect(validateOrder(current, ['a', 'b', 'c'])).toEqual([]);
  });

  it('пустой список допустим для пустого родителя', () => {
    expect(validateOrder([], [])).toEqual([]);
  });

  it.each([
    ['пропущен элемент', ['a', 'b'], ['missing']],
    ['чужой элемент', ['a', 'b', 'c', 'x'], ['unknown']],
    ['замена чужим', ['a', 'b', 'x'], ['unknown', 'missing']],
    ['дубликат', ['a', 'a', 'b', 'c'], ['duplicate']],
    ['пустой список для непустого родителя', [], ['missing']],
  ])('%s', (_name, ordered, rules) => {
    const violations = validateOrder(current, ordered);
    expect(violations.map((v) => v.rule).sort()).toEqual([...rules].sort());
    expect(violations.every((v) => v.field === 'ids')).toBe(true);
  });
});
