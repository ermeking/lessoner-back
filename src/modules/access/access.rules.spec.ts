import {
  canReadLesson,
  canSeeSolution,
  canSubmit,
  getCourseLessonStates,
  getLessonState,
  LessonState,
  LessonStateInput,
  orderCourseLessons,
} from './access.rules';

// Each row is a case from docs/DOMAIN-SHARED.md, section 5.

describe('canReadLesson — таблица 5.2', () => {
  it.each<
    [
      string,
      { isFreeCourse: boolean; isPreview: boolean; hasGrant: boolean },
      boolean,
    ]
  >([
    [
      'бесплатный курс, гость',
      { isFreeCourse: true, isPreview: false, hasGrant: false },
      true,
    ],
    [
      'бесплатный курс, вошедший с доступом',
      { isFreeCourse: true, isPreview: false, hasGrant: true },
      true,
    ],
    [
      'платный курс, превью, гость',
      { isFreeCourse: false, isPreview: true, hasGrant: false },
      true,
    ],
    [
      'платный курс, превью, с доступом',
      { isFreeCourse: false, isPreview: true, hasGrant: true },
      true,
    ],
    [
      'платный курс, обычный урок, без доступа',
      { isFreeCourse: false, isPreview: false, hasGrant: false },
      false,
    ],
    [
      'платный курс, обычный урок, с доступом',
      { isFreeCourse: false, isPreview: false, hasGrant: true },
      true,
    ],
  ])('%s', (_name, input, expected) => {
    expect(canReadLesson(input)).toBe(expected);
  });
});

const base: LessonStateInput = {
  isFreeCourse: true,
  isPreview: false,
  hasGrant: false,
  isFirstInCourse: false,
  previousCompleted: false,
  isCompleted: false,
};

describe('canSubmit — правило 5.3.3, сдавать по порядку', () => {
  it.each<[string, Partial<LessonStateInput>, boolean]>([
    ['первый урок курса', { isFirstInCourse: true }, true],
    ['предыдущий урок завершён', { previousCompleted: true }, true],
    ['предыдущий урок не завершён', {}, false],
    [
      'платный урок без доступа, даже первый',
      { isFreeCourse: false, isFirstInCourse: true },
      false,
    ],
    [
      'платный превью-урок, первый, без доступа',
      { isFreeCourse: false, isPreview: true, isFirstInCourse: true },
      true,
    ],
    [
      'платный урок с доступом, предыдущий завершён',
      { isFreeCourse: false, hasGrant: true, previousCompleted: true },
      true,
    ],
  ])('%s', (_name, patch, expected) => {
    expect(canSubmit({ ...base, ...patch })).toBe(expected);
  });
});

describe('getLessonState — таблица 5.4', () => {
  it.each<[string, Partial<LessonStateInput>, LessonState]>([
    ['завершённый урок', { isCompleted: true }, LessonState.COMPLETED],
    [
      'завершённый урок, даже если доступ потерян',
      { isCompleted: true, isFreeCourse: false },
      LessonState.COMPLETED,
    ],
    [
      'первый урок бесплатного курса',
      { isFirstInCourse: true },
      LessonState.AVAILABLE,
    ],
    ['предыдущий завершён', { previousCompleted: true }, LessonState.AVAILABLE],
    ['предыдущий не завершён', {}, LessonState.LOCKED],
    [
      'платный урок без доступа',
      { isFreeCourse: false, isFirstInCourse: true },
      LessonState.NO_ACCESS,
    ],
    [
      'платный превью-урок без доступа, первый',
      { isFreeCourse: false, isPreview: true, isFirstInCourse: true },
      LessonState.AVAILABLE,
    ],
    [
      'платный превью-урок без доступа, не по порядку',
      { isFreeCourse: false, isPreview: true },
      LessonState.LOCKED,
    ],
    [
      'платный урок с доступом, по порядку',
      { isFreeCourse: false, hasGrant: true, previousCompleted: true },
      LessonState.AVAILABLE,
    ],
  ])('%s', (_name, patch, expected) => {
    expect(getLessonState({ ...base, ...patch })).toBe(expected);
  });
});

describe('canSeeSolution — правило 5.3.5', () => {
  it.each<
    [
      string,
      { hasPassedSubmission: boolean; openedHints: number; totalHints: number },
      boolean,
    ]
  >([
    [
      'есть успешная сдача',
      { hasPassedSubmission: true, openedHints: 0, totalHints: 3 },
      true,
    ],
    [
      'открыты все подсказки',
      { hasPassedSubmission: false, openedHints: 3, totalHints: 3 },
      true,
    ],
    [
      'открыты не все подсказки',
      { hasPassedSubmission: false, openedHints: 2, totalHints: 3 },
      false,
    ],
    [
      'ничего не сделано',
      { hasPassedSubmission: false, openedHints: 0, totalHints: 3 },
      false,
    ],
  ])('%s', (_name, input, expected) => {
    expect(canSeeSolution(input)).toBe(expected);
  });
});

describe('orderCourseLessons — порядок 5.3.3', () => {
  it('сортирует сначала по модулю, затем по уроку', () => {
    const lessons = [
      { id: 'm2-l1', position: 1, module: { position: 2 } },
      { id: 'm1-l2', position: 2, module: { position: 1 } },
      { id: 'm1-l1', position: 1, module: { position: 1 } },
    ];
    expect(orderCourseLessons(lessons).map((l) => l.id)).toEqual([
      'm1-l1',
      'm1-l2',
      'm2-l1',
    ]);
  });
});

describe('getCourseLessonStates', () => {
  const lessons = [
    { id: 'a', isPreview: false },
    { id: 'b', isPreview: false },
    { id: 'c', isPreview: false },
  ];

  it('открывает уроки по мере завершения предыдущих', () => {
    const states = getCourseLessonStates(
      lessons,
      { isFreeCourse: true, hasGrant: false },
      new Set(['a']),
    );
    expect([...states.values()]).toEqual([
      LessonState.COMPLETED,
      LessonState.AVAILABLE,
      LessonState.LOCKED,
    ]);
  });

  it('у платного курса без доступа открыто только превью', () => {
    const paid = [
      { id: 'p', isPreview: true },
      { id: 'q', isPreview: false },
    ];
    const states = getCourseLessonStates(
      paid,
      { isFreeCourse: false, hasGrant: false },
      new Set(),
    );
    expect([...states.values()]).toEqual([
      LessonState.AVAILABLE,
      LessonState.NO_ACCESS,
    ]);
  });
});
