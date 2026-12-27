import {
  decodeFlowCookie,
  encodeFlowCookie,
  flowClearCookieOptions,
  flowCookieOptions,
  GoogleFlowCookie,
} from './google-flow.cookie';

const value: GoogleFlowCookie = {
  state: 's',
  nonce: 'n',
  codeVerifier: 'v',
  redirect: '/ky/courses/x?a=1',
  locale: 'ky',
};

describe('flow cookie', () => {
  it('значение переживает кодирование и разбор', () => {
    expect(decodeFlowCookie(encodeFlowCookie(value))).toEqual(value);
  });

  it.each<[string, unknown]>([
    ['нет куки', undefined],
    ['пустая строка', ''],
    ['не base64', '%%%'],
    ['не JSON', Buffer.from('hello').toString('base64url')],
    [
      'JSON без нужных полей',
      Buffer.from('{"state":"s"}').toString('base64url'),
    ],
    [
      'поля неверного типа',
      Buffer.from(
        '{"state":1,"nonce":2,"codeVerifier":3,"redirect":4,"locale":5}',
      ).toString('base64url'),
    ],
    ['число вместо строки', 42],
  ])('%s считается отсутствием куки', (_name, raw) => {
    expect(decodeFlowCookie(raw)).toBeNull();
  });

  it('кука живёт 10 минут, httpOnly, Lax, только на путь Google', () => {
    expect(flowCookieOptions(false)).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 600_000,
      path: '/api/v1/auth/google',
      secure: false,
    });
    expect(flowCookieOptions(true).secure).toBe(true);
  });

  it('очистка куки не содержит maxAge', () => {
    expect(flowClearCookieOptions(true)).not.toHaveProperty('maxAge');
  });
});
