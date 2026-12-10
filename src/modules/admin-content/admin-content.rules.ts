import type {
  CourseAccess,
  TranslationStatus,
} from '../../generated/prisma/client.js';
import { ContentEntity } from './content-entity';

// Source of truth: docs/DOMAIN-SHARED.md, sections 2 and 3. Pure functions, no Prisma and no Nest.

export interface RuleViolation {
  field: string;
  rule: string;
}

// ───────────────────────── Translation status ─────────────────────────

// DRAFT → REVIEW → PUBLISHED; unpublishing is PUBLISHED → DRAFT. Nothing else is allowed.
const ALLOWED_TRANSITIONS: Record<TranslationStatus, TranslationStatus[]> = {
  DRAFT: ['REVIEW'],
  REVIEW: ['PUBLISHED'],
  PUBLISHED: ['DRAFT'],
};

export function canTransition(
  from: TranslationStatus,
  to: TranslationStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

// ───────────────────────── Course price ─────────────────────────

export interface CoursePricing {
  access: CourseAccess;
  price: number;
}

export type PricingResult =
  | { ok: true; pricing: CoursePricing }
  | { ok: false; violations: RuleViolation[] };

/**
 * Applies a change of `access` and/or `price` to the current course values.
 * A FREE course always costs 0, a PAID one costs more than 0 (DOMAIN, section 2).
 * Switching to FREE without a price zeroes it; switching to PAID needs an explicit price.
 */
export function resolveCoursePricing(
  current: CoursePricing,
  change: { access?: CourseAccess; price?: number },
): PricingResult {
  const access = change.access ?? current.access;
  const price = change.price ?? (access === 'FREE' ? 0 : current.price);

  if (access === 'FREE' && price !== 0) {
    return { ok: false, violations: [{ field: 'price', rule: 'zeroForFree' }] };
  }
  if (access === 'PAID' && price <= 0) {
    return {
      ok: false,
      violations: [{ field: 'price', rule: 'positiveForPaid' }],
    };
  }
  return { ok: true, pricing: { access, price } };
}

// ───────────────────────── Translation content ─────────────────────────

export const HINTS_COUNT = 3;

export interface TranslationInput {
  title?: string;
  description?: string;
  shortDescription?: string;
  body?: string;
  statement?: string;
  hints?: string[];
}

type TranslationField = keyof TranslationInput;

// What each entity's translation consists of (prisma/schema.prisma, *Translation models).
export const TRANSLATION_FIELDS: Record<ContentEntity, TranslationField[]> = {
  tracks: ['title', 'description'],
  courses: ['title', 'shortDescription', 'description'],
  modules: ['title'],
  lessons: ['title', 'body'],
  exercises: ['title', 'statement', 'hints'],
};

const ALL_FIELDS: TranslationField[] = [
  'title',
  'description',
  'shortDescription',
  'body',
  'statement',
  'hints',
];

/**
 * One flat input serves every entity, so the required set is checked here:
 * every field of the entity must be present, any other field must be absent.
 */
export function validateTranslationInput(
  entity: ContentEntity,
  input: TranslationInput,
): RuleViolation[] {
  const expected = TRANSLATION_FIELDS[entity];
  const violations: RuleViolation[] = [];

  for (const field of ALL_FIELDS) {
    const sent = input[field] !== undefined;
    if (expected.includes(field) && !sent) {
      violations.push({ field, rule: 'required' });
    } else if (!expected.includes(field) && sent) {
      violations.push({ field, rule: 'notAllowed' });
    }
  }

  // Always exactly three hints: easy → approach → almost the solution (CONTENT-FORMAT, section 5).
  if (input.hints !== undefined && input.hints.length !== HINTS_COUNT) {
    violations.push({ field: 'hints', rule: 'exactlyThree' });
  }
  return violations;
}

// ───────────────────────── Order ─────────────────────────

/**
 * The new order must be a permutation of the current children: no duplicates,
 * nothing missing and nothing foreign. Otherwise part of the list would silently keep old positions.
 */
export function validateOrder(
  currentIds: readonly string[],
  orderedIds: readonly string[],
): RuleViolation[] {
  const current = new Set(currentIds);
  const seen = new Set<string>();
  const violations: RuleViolation[] = [];

  for (const id of orderedIds) seen.add(id);
  if (seen.size !== orderedIds.length) {
    violations.push({ field: 'ids', rule: 'duplicate' });
  }
  if (orderedIds.some((id) => !current.has(id))) {
    violations.push({ field: 'ids', rule: 'unknown' });
  }
  if (currentIds.some((id) => !seen.has(id))) {
    violations.push({ field: 'ids', rule: 'missing' });
  }
  return violations;
}
