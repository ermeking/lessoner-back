import { DEFAULT_MAIL_FROM, validateEnv } from './env.schema';

const base = {
  DATABASE_URL: 'postgresql://x',
  APP_URL: 'http://localhost:3001',
};

describe('validateEnv', () => {
  it('в разработке почта берёт значения по умолчанию (mailpit)', () => {
    const env = validateEnv({ ...base, NODE_ENV: 'development' });
    expect(env.SMTP_PORT).toBe(1025);
    expect(env.SMTP_HOST).toBeUndefined();
    expect(DEFAULT_MAIL_FROM).toContain('@');
  });

  it('в продакшне SMTP_HOST и MAIL_FROM обязательны', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'production' })).toThrow(
      /SMTP_HOST is required in production.*MAIL_FROM is required in production/,
    );
  });

  it('в продакшне с почтовыми настройками конфигурация проходит', () => {
    expect(
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        SMTP_HOST: 'smtp.example.kg',
        SMTP_PORT: '587',
        MAIL_FROM: 'Site <no-reply@example.kg>',
      }).SMTP_PORT,
    ).toBe(587);
  });

  it.each(['localhost:3001', 'ftp://example.kg', 'example.kg', ''])(
    'APP_URL "%s" отклоняется: нужен полный http(s) URL',
    (appUrl) => {
      expect(() => validateEnv({ ...base, APP_URL: appUrl })).toThrow(
        /APP_URL/,
      );
    },
  );

  it('Google включается только парой GOOGLE_CLIENT_ID и GOOGLE_CLIENT_SECRET', () => {
    expect(() => validateEnv({ ...base, GOOGLE_CLIENT_ID: 'id' })).toThrow(
      /GOOGLE_CLIENT_SECRET.*together/,
    );
    expect(() => validateEnv({ ...base, GOOGLE_CLIENT_SECRET: 's' })).toThrow(
      /GOOGLE_CLIENT_ID.*together/,
    );
    expect(
      validateEnv({
        ...base,
        GOOGLE_CLIENT_ID: 'id',
        GOOGLE_CLIENT_SECRET: 's',
      }).GOOGLE_CLIENT_ID,
    ).toBe('id');
    expect(validateEnv(base).GOOGLE_CLIENT_ID).toBeUndefined();
  });
});
