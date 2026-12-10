import {
  isSafeRedirectPath,
  localeFromPath,
  planGoogleLogin,
  resolveRedirect,
} from './google.rules';

describe('isSafeRedirectPath', () => {
  it.each<[string, unknown, boolean]>([
    ['корень', '/', true],
    ['путь с языком', '/ru/courses/js-basics', true],
    ['путь с запросом', '/ky/courses/x?tab=1#top', true],
    ['абсолютный URL', 'https://evil.example', false],
    ['протокол-относительный URL', '//evil.example', false],
    ['обратный слеш', '/\\evil.example', false],
    ['слеш и обратный слеш', '/\\/evil.example', false],
    ['без ведущего слеша', 'ru/courses', false],
    ['схема javascript', 'javascript:alert(1)', false],
    ['пробел в начале пути', '/ a', false],
    ['перенос строки', '/a\nSet-Cookie: x=1', false],
    ['табуляция', '/a\tb', false],
    ['пустая строка', '', false],
    ['не строка', 42, false],
    ['слишком длинный', '/' + 'a'.repeat(600), false],
  ])('%s', (_name, value, expected) => {
    expect(isSafeRedirectPath(value)).toBe(expected);
  });
});

describe('resolveRedirect', () => {
  it('безопасный путь возвращается как есть', () => {
    expect(resolveRedirect('/en/tracks')).toBe('/en/tracks');
  });

  it.each([undefined, '', '//evil.example', 'https://evil.example'])(
    'небезопасное значение %p заменяется главной страницей',
    (value) => {
      expect(resolveRedirect(value)).toBe('/');
    },
  );
});

describe('localeFromPath', () => {
  it.each<[string | undefined, string]>([
    ['/ky/courses/x', 'ky'],
    ['/en', 'en'],
    ['/ru/', 'ru'],
    ['/de/courses', 'ru'],
    ['/', 'ru'],
    [undefined, 'ru'],
  ])('%s → %s', (path, expected) => {
    expect(localeFromPath(path)).toBe(expected);
  });
});

describe('planGoogleLogin', () => {
  const free = { id: 'u1', blocked: false, emailVerified: true };

  it.each<[string, Parameters<typeof planGoogleLogin>[0], unknown]>([
    [
      'новый пользователь создаётся',
      { linkedUser: null, emailUser: null },
      { kind: 'CREATE' },
    ],
    [
      'Google уже привязан: обычный вход',
      { linkedUser: { id: 'u1', blocked: false }, emailUser: null },
      { kind: 'SIGN_IN', userId: 'u1' },
    ],
    [
      'Google привязан, пользователь заблокирован',
      { linkedUser: { id: 'u1', blocked: true }, emailUser: null },
      { kind: 'BLOCKED' },
    ],
    [
      'есть аккаунт с таким email и подтверждённой почтой: привязка',
      { linkedUser: null, emailUser: free },
      { kind: 'LINK', userId: 'u1' },
    ],
    [
      'есть аккаунт с неподтверждённой почтой: привязка и перехват (пароль сбрасывается)',
      { linkedUser: null, emailUser: { ...free, emailVerified: false } },
      { kind: 'LINK_AND_TAKE_OVER', userId: 'u1' },
    ],
    [
      'аккаунт с таким email заблокирован',
      { linkedUser: null, emailUser: { ...free, blocked: true } },
      { kind: 'BLOCKED' },
    ],
    [
      'привязка по sub главнее совпадения по email',
      {
        linkedUser: { id: 'u1', blocked: false },
        emailUser: { id: 'u2', blocked: false, emailVerified: false },
      },
      { kind: 'SIGN_IN', userId: 'u1' },
    ],
  ])('%s', (_name, input, expected) => {
    expect(planGoogleLogin(input)).toEqual(expected);
  });
});
