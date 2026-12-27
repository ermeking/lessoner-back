import { validateEnv } from './env.schema';

const base = {
  DATABASE_URL: 'postgresql://x',
  APP_URL: 'http://localhost:3001',
};

describe('validateEnv', () => {
  it('корректная конфигурация проходит', () => {
    expect(validateEnv(base).APP_URL).toBe('http://localhost:3001');
  });

  it.each(['localhost:3001', 'ftp://example.kg', 'example.kg', ''])(
    'APP_URL "%s" отклоняется: нужен полный http(s) URL',
    (appUrl) => {
      expect(() => validateEnv({ ...base, APP_URL: appUrl })).toThrow(
        /APP_URL/,
      );
    },
  );
});
