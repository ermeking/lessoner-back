import { pickAnyTitle, pickTranslation, TranslationLike } from './translations';

type T = TranslationLike & { title: string };

const t = (
  locale: T['locale'],
  status: string,
  title = `${locale}-${status}`,
): T => ({ locale, status, title });

describe('pickTranslation', () => {
  it('отдаёт опубликованный перевод на запрошенном языке', () => {
    const result = pickTranslation(
      [t('ru', 'PUBLISHED'), t('en', 'PUBLISHED')],
      'en',
    );
    expect(result).toEqual({
      translation: t('en', 'PUBLISHED'),
      isFallback: false,
    });
  });

  it('откатывается на опубликованный русский, если перевода нет', () => {
    const result = pickTranslation([t('ru', 'PUBLISHED')], 'ky');
    expect(result).toEqual({
      translation: t('ru', 'PUBLISHED'),
      isFallback: true,
    });
  });

  it('не показывает неопубликованный перевод, а откатывается на русский', () => {
    const result = pickTranslation(
      [t('ru', 'PUBLISHED'), t('en', 'REVIEW')],
      'en',
    );
    expect(result?.isFallback).toBe(true);
    expect(result?.translation.locale).toBe('ru');
  });

  it('возвращает null, если нет даже опубликованного русского', () => {
    expect(
      pickTranslation([t('ru', 'DRAFT'), t('en', 'PUBLISHED')], 'ky'),
    ).toBeNull();
    expect(pickTranslation([], 'ru')).toBeNull();
  });

  it('для русского языка isFallback = false', () => {
    expect(pickTranslation([t('ru', 'PUBLISHED')], 'ru')?.isFallback).toBe(
      false,
    );
  });
});

describe('pickAnyTitle: подпись для админки', () => {
  const titled = (locale: T['locale'], title: string) => ({ locale, title });

  it('русское название, если оно есть, в любом статусе', () => {
    expect(pickAnyTitle([titled('en', 'Hello'), titled('ru', 'Привет')])).toBe(
      'Привет',
    );
  });

  it('иначе первый имеющийся: кыргызский раньше английского', () => {
    expect(pickAnyTitle([titled('en', 'Hello'), titled('ky', 'Салам')])).toBe(
      'Салам',
    );
    expect(pickAnyTitle([titled('en', 'Hello')])).toBe('Hello');
  });

  it('без переводов — null', () => {
    expect(pickAnyTitle([])).toBeNull();
  });
});
