import type { Locale } from '../generated/prisma/client.js';

// Источник правил — docs/DOMAIN-SHARED.md, раздел 3.
export const FALLBACK_LOCALE: Locale = 'ru';

export interface TranslationLike {
  locale: Locale;
  status: string;
}

export interface PickedTranslation<T> {
  translation: T;
  isFallback: boolean;
}

/**
 * Picks the published translation for `locale`, falling back to published `ru`.
 * Returns null when neither exists: the entity must not be shown publicly.
 */
export function pickTranslation<T extends TranslationLike>(
  translations: readonly T[],
  locale: Locale,
): PickedTranslation<T> | null {
  const published = translations.filter((t) => t.status === 'PUBLISHED');

  const exact = published.find((t) => t.locale === locale);
  if (exact) {
    return { translation: exact, isFallback: false };
  }

  const fallback = published.find((t) => t.locale === FALLBACK_LOCALE);
  if (fallback) {
    return { translation: fallback, isFallback: true };
  }

  return null;
}

/** Prisma `where` for loading only the translations pickTranslation may use. */
export function translationWhere(locale: Locale) {
  return {
    status: 'PUBLISHED' as const,
    locale: { in: [...new Set<Locale>([locale, FALLBACK_LOCALE])] },
  };
}

const LABEL_ORDER: Locale[] = [FALLBACK_LOCALE, 'ky', 'en'];

/**
 * A label for admin screens, where unpublished texts matter too: the Russian title,
 * otherwise the first one that exists, in any status. Public pages use pickTranslation instead.
 */
export function pickAnyTitle(
  translations: readonly { locale: Locale; title: string }[],
): string | null {
  for (const locale of LABEL_ORDER) {
    const found = translations.find((t) => t.locale === locale);
    if (found) return found.title;
  }
  return null;
}
