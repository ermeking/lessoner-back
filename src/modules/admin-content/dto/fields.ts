import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { trimString } from '../../../common/dto/transforms';

// Optional fields: a missing one stays as it is, but an explicit `null` is an error,
// because @IsOptional() would let it through and a non-null column would turn it into a 500.
// Nullable columns (icon, coverUrl, minutes, ...) use @IsOptional() instead: null clears them.
export const whenSent = (_object: unknown, value: unknown): boolean =>
  value !== undefined;

// docs/CONTENT-FORMAT-SHARED.md, section 1: lower-case Latin letters, digits and hyphens.
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SLUG_MAX = 80;

/** Trimmed text of 1..max characters. */
export function TextField(max: number, options: { optional?: boolean } = {}) {
  const schema = { minLength: 1, maxLength: max };
  return applyDecorators(
    options.optional ? ApiPropertyOptional(schema) : ApiProperty(schema),
    Transform(trimString),
    ...(options.optional ? [ValidateIf(whenSent)] : []),
    IsString(),
    MinLength(1),
    MaxLength(max),
  );
}

/** Code is stored as typed: no trimming, because indentation and newlines matter. */
export function CodeField(
  max: number,
  options: { optional?: boolean; allowEmpty?: boolean } = {},
) {
  const minLength = options.allowEmpty ? 0 : 1;
  const schema = { minLength, maxLength: max };
  return applyDecorators(
    options.optional ? ApiPropertyOptional(schema) : ApiProperty(schema),
    ...(options.optional ? [ValidateIf(whenSent)] : []),
    IsString(),
    MinLength(minLength),
    MaxLength(max),
  );
}

export function SlugField(options: { optional?: boolean } = {}) {
  const schema = {
    maxLength: SLUG_MAX,
    pattern: SLUG_PATTERN.source,
    example: 'js-basics',
    description:
      'Lower-case Latin letters, digits and hyphens; unique in its parent',
  };
  return applyDecorators(
    options.optional ? ApiPropertyOptional(schema) : ApiProperty(schema),
    Transform(trimString),
    ...(options.optional ? [ValidateIf(whenSent)] : []),
    IsString(),
    MaxLength(SLUG_MAX),
    Matches(SLUG_PATTERN),
  );
}
