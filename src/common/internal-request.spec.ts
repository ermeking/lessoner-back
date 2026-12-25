import { isInternalRead } from './internal-request';

describe('isInternalRead', () => {
  const visitor = { 'x-forwarded-for': '203.0.113.7' };

  it.each([
    ['сайт рендерит страницу', 'GET', {}, true, true],
    ['посетитель через Caddy', 'GET', visitor, true, false],
    ['запись изнутри всё равно под лимитом', 'POST', {}, true, false],
    ['в разработке и тестах лимиты для всех', 'GET', {}, false, false],
  ])('%s', (_name, method, headers, isProduction, expected) => {
    expect(isInternalRead({ method, headers }, isProduction)).toBe(expected);
  });
});
