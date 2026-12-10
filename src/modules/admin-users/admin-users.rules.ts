import type { CourseAccess } from '../../generated/prisma/client.js';

// Pure rules of the user administration; docs/DOMAIN-SHARED.md, sections 2 and 4.

/** An administrator must not lock themselves out: blocking is for other people's accounts. */
export function canBlockUser(actorId: string, targetId: string): boolean {
  return actorId !== targetId;
}

/**
 * An access grant is the right to a paid course (DOMAIN, section 2). For a free course it would
 * change nothing, and in v2 it would pollute the picture of who bought what.
 */
export function canGrantCourse(access: CourseAccess): boolean {
  return access === 'PAID';
}
