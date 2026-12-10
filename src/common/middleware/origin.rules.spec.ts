import { isAllowedOrigin, isMutatingMethod } from './origin.rules';

describe('isMutatingMethod', () => {
  it.each([
    ['POST', true],
    ['put', true],
    ['PATCH', true],
    ['DELETE', true],
    ['GET', false],
    ['HEAD', false],
    ['OPTIONS', false],
  ])('%s → %s', (method, expected) => {
    expect(isMutatingMethod(method)).toBe(expected);
  });
});

describe('isAllowedOrigin', () => {
  const appUrl = 'https://example.kg';

  it.each<[string, string | undefined, boolean]>([
    ['тот же origin', 'https://example.kg', true],
    ['чужой домен', 'https://evil.example', false],
    ['тот же хост, другая схема', 'http://example.kg', false],
    ['тот же хост, другой порт', 'https://example.kg:8443', false],
    ['поддомен', 'https://www.example.kg', false],
    ['origin: null (iframe, file://)', 'null', false],
    ['заголовка нет', undefined, false],
  ])('%s', (_name, origin, expected) => {
    expect(isAllowedOrigin(origin, appUrl)).toBe(expected);
  });

  it('Origin: null не проходит даже при неверно заданном APP_URL без схемы http(s)', () => {
    expect(isAllowedOrigin('null', 'localhost:3001')).toBe(false);
  });

  it('APP_URL со слешем и путём сравнивается по origin', () => {
    expect(isAllowedOrigin('https://example.kg', 'https://example.kg/')).toBe(
      true,
    );
  });
});
