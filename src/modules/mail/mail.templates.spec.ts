import { Locale } from '../../generated/prisma/client.js';
import {
  buildLink,
  escapeHtml,
  resetPasswordMessage,
  verifyEmailMessage,
} from './mail.templates';

const URL_ = 'https://example.kg/ru/verify-email?token=abc_123-XYZ';
const locales: Locale[] = ['ru', 'ky', 'en'];

describe.each(locales)('письма на языке %s', (locale) => {
  it('письмо подтверждения содержит ссылку, имя и тему', () => {
    const mail = verifyEmailMessage(locale, 'a@test.local', 'Айбек', URL_);
    expect(mail.to).toBe('a@test.local');
    expect(mail.subject.length).toBeGreaterThan(5);
    expect(mail.text).toContain(URL_);
    expect(mail.text).toContain('Айбек');
    expect(mail.html).toContain(`href="${URL_}"`);
  });

  it('письмо сброса пароля содержит ссылку и отличается от письма подтверждения', () => {
    const verify = verifyEmailMessage(locale, 'a@test.local', 'Айбек', URL_);
    const reset = resetPasswordMessage(locale, 'a@test.local', 'Айбек', URL_);
    expect(reset.text).toContain(URL_);
    expect(reset.subject).not.toBe(verify.subject);
    expect(reset.text).not.toBe(verify.text);
  });
});

describe('языки писем различаются', () => {
  it('тема письма на ru, ky и en разная', () => {
    const subjects = locales.map(
      (l) => verifyEmailMessage(l, 'a@test.local', 'A', URL_).subject,
    );
    expect(new Set(subjects).size).toBe(3);
  });

  it('кыргызское письмо написано кириллицей, английское — латиницей', () => {
    expect(verifyEmailMessage('ky', 'a@test.local', 'A', URL_).text).toMatch(
      /[ңүө]/,
    );
    expect(verifyEmailMessage('en', 'a@test.local', 'A', URL_).text).toContain(
      'Please confirm',
    );
  });
});

describe('экранирование HTML', () => {
  it('имя пользователя с разметкой не попадает в HTML как есть', () => {
    const mail = verifyEmailMessage(
      'en',
      'a@test.local',
      '<script>alert(1)</script>',
      URL_,
    );
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    // В текстовой версии разметки нет, экранировать нечего.
    expect(mail.text).toContain('<script>alert(1)</script>');
  });

  it.each([
    ['&', '&amp;'],
    ['<', '&lt;'],
    ['>', '&gt;'],
    ['"', '&quot;'],
    ["'", '&#39;'],
  ])('%s → %s', (raw, escaped) => {
    expect(escapeHtml(raw)).toBe(escaped);
  });
});

describe('buildLink', () => {
  it('собирает ссылку на страницу сайта с языком и токеном', () => {
    expect(
      buildLink('https://example.kg', 'ky', 'reset-password', 'tok_1'),
    ).toBe('https://example.kg/ky/reset-password?token=tok_1');
  });

  it('не удваивает слеш, если APP_URL заканчивается на него', () => {
    expect(buildLink('https://example.kg/', 'en', 'verify-email', 't')).toBe(
      'https://example.kg/en/verify-email?token=t',
    );
  });

  it('работает с портом разработки', () => {
    expect(buildLink('http://localhost:3001', 'ru', 'verify-email', 't')).toBe(
      'http://localhost:3001/ru/verify-email?token=t',
    );
  });
});
