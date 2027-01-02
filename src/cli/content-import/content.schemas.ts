import { z } from 'zod';
import { SLUG_MAX, SLUG_PATTERN } from '../../modules/admin-content/dto/fields';

// Repeats tools/schemas.mjs of edu-content (docs/CONTENT-FORMAT-SHARED.md, sections 1-6).

const text = (max: number) => z.string().trim().min(1).max(max);
const slug = z
  .string()
  .max(SLUG_MAX)
  .regex(SLUG_PATTERN, 'only a-z, 0-9 and single hyphens');

const translations = <T extends z.ZodRawShape>(shape: T) => {
  const translation = z.strictObject(shape);
  return z.strictObject({
    ru: translation,
    ky: translation.optional(),
    en: translation.optional(),
  });
};

export const trackSchema = z.strictObject({
  slug,
  icon: text(50),
  position: z.int().min(0).max(10_000),
  courses: z.array(slug).max(200),
  translations: translations({ title: text(200), description: text(20_000) }),
});

export const courseSchema = z
  .strictObject({
    slug,
    level: z.enum(['JUNIOR', 'MIDDLE', 'SENIOR']),
    access: z.enum(['FREE', 'PAID']),
    price: z.int().min(0).max(1_000_000),
    translations: translations({
      title: text(200),
      shortDescription: text(500),
      description: text(20_000),
    }),
  })
  .refine((course) => (course.access === 'FREE') === (course.price === 0), {
    path: ['price'],
    message: 'must be 0 for FREE and more than 0 for PAID',
  });

export const moduleSchema = z.strictObject({
  translations: translations({ title: text(200) }),
});

export const lessonSchema = z.strictObject({
  isPreview: z.boolean(),
  minutes: z.int().min(1).max(600),
});

export const exerciseSchema = z.strictObject({
  runtime: z.enum(['js', 'sql', 'python', 'text']),
});

export const lessonFrontmatter = z.strictObject({ title: text(200) });

export const exerciseFrontmatter = z.strictObject({
  title: text(200),
  hints: z.array(text(5_000)).length(3),
});
