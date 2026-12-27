import type { Locale } from '../../generated/prisma/client.js';

/** Working name of the product, used in letters; one place to change once the name is final. */
export const SITE_NAME = 'Lessoner';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

interface Copy {
  verifySubject: string;
  verifyIntro: string;
  verifyButton: string;
  verifyExpiry: string;
  resetSubject: string;
  resetIntro: string;
  resetButton: string;
  resetExpiry: string;
  hello: (name: string) => string;
  ignore: string;
  linkHint: string;
}

// DRAFT: the Kyrgyz texts must be reviewed by a native speaker (docs/DOMAIN-SHARED.md, section 3).
const COPY: Record<Locale, Copy> = {
  ru: {
    verifySubject: `Подтвердите email на ${SITE_NAME}`,
    verifyIntro:
      'Подтвердите, что этот адрес принадлежит вам. Это нужно, чтобы мы могли связаться с вами.',
    verifyButton: 'Подтвердить email',
    verifyExpiry: 'Ссылка действует 24 часа.',
    resetSubject: `Сброс пароля на ${SITE_NAME}`,
    resetIntro:
      'Мы получили запрос на сброс пароля. Чтобы задать новый пароль, перейдите по ссылке.',
    resetButton: 'Сбросить пароль',
    resetExpiry:
      'Ссылка действует 1 час и работает один раз. После смены пароля все ваши сессии будут завершены.',
    hello: (name) => `Здравствуйте, ${name}!`,
    ignore: 'Если это были не вы, просто проигнорируйте это письмо.',
    linkHint: 'Если кнопка не работает, скопируйте ссылку в браузер:',
  },
  ky: {
    verifySubject: `${SITE_NAME}: электрондук почтаны ырастаңыз`,
    verifyIntro:
      'Бул дарек сизге таандык экенин ырастаңыз. Бул биз сиз менен байланыша алышыбыз үчүн керек.',
    verifyButton: 'Почтаны ырастоо',
    verifyExpiry: 'Шилтеме 24 саат аракеттенет.',
    resetSubject: `${SITE_NAME}: сыр сөздү калыбына келтирүү`,
    resetIntro:
      'Сыр сөздү калыбына келтирүү боюнча өтүнүч алдык. Жаңы сыр сөз коюу үчүн шилтемеге өтүңүз.',
    resetButton: 'Сыр сөздү калыбына келтирүү',
    resetExpiry:
      'Шилтеме 1 саат аракеттенет жана бир гана жолу иштейт. Сыр сөз өзгөргөндөн кийин бардык сеанстарыңыз токтотулат.',
    hello: (name) => `Саламатсызбы, ${name}!`,
    ignore: 'Эгер бул сиз болбосоңуз, бул катты жөн эле эске албай коюңуз.',
    linkHint: 'Эгер баскыч иштебесе, шилтемени браузерге көчүрүп салыңыз:',
  },
  en: {
    verifySubject: `Confirm your email on ${SITE_NAME}`,
    verifyIntro:
      'Please confirm that this address belongs to you, so that we can reach you when needed.',
    verifyButton: 'Confirm email',
    verifyExpiry: 'The link is valid for 24 hours.',
    resetSubject: `Reset your password on ${SITE_NAME}`,
    resetIntro:
      'We received a request to reset your password. Follow the link to choose a new one.',
    resetButton: 'Reset password',
    resetExpiry:
      'The link is valid for 1 hour and works once. After the password changes, all your sessions will be signed out.',
    hello: (name) => `Hello, ${name}!`,
    ignore: 'If this was not you, just ignore this email.',
    linkHint: 'If the button does not work, copy this link into your browser:',
  },
};

/** User-controlled text goes into HTML, so it is always escaped. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function render(
  to: string,
  subject: string,
  name: string,
  intro: string,
  button: string,
  expiry: string,
  url: string,
  copy: Copy,
): MailMessage {
  const greeting = copy.hello(name);
  const text = [greeting, '', intro, '', url, '', expiry, copy.ignore].join(
    '\n',
  );
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f4f4f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:480px;background:#ffffff;border-radius:12px;padding:32px" cellpadding="0" cellspacing="0"><tr><td>
<p style="margin:0 0 16px;font-size:18px;font-weight:600">${escapeHtml(greeting)}</p>
<p style="margin:0 0 24px;font-size:16px;line-height:1.5">${escapeHtml(intro)}</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-size:16px">${escapeHtml(button)}</a></p>
<p style="margin:0 0 8px;font-size:14px;color:#52525b">${escapeHtml(copy.linkHint)}</p>
<p style="margin:0 0 24px;font-size:14px;word-break:break-all"><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>
<p style="margin:0 0 8px;font-size:14px;color:#52525b">${escapeHtml(expiry)}</p>
<p style="margin:0;font-size:14px;color:#52525b">${escapeHtml(copy.ignore)}</p>
</td></tr></table>
</td></tr></table>
</body></html>`;
  return { to, subject, text, html };
}

export function verifyEmailMessage(
  locale: Locale,
  to: string,
  name: string,
  url: string,
): MailMessage {
  const copy = COPY[locale];
  return render(
    to,
    copy.verifySubject,
    name,
    copy.verifyIntro,
    copy.verifyButton,
    copy.verifyExpiry,
    url,
    copy,
  );
}

export function resetPasswordMessage(
  locale: Locale,
  to: string,
  name: string,
  url: string,
): MailMessage {
  const copy = COPY[locale];
  return render(
    to,
    copy.resetSubject,
    name,
    copy.resetIntro,
    copy.resetButton,
    copy.resetExpiry,
    url,
    copy,
  );
}

/** Link to a page of the website: APP_URL/{locale}/{page}?token=… */
export function buildLink(
  appUrl: string,
  locale: Locale,
  page: 'verify-email' | 'reset-password',
  token: string,
): string {
  const url = new URL(`/${locale}/${page}`, appUrl);
  url.searchParams.set('token', token);
  return url.toString();
}
