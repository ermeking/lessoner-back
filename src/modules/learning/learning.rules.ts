// Pure rules of learning progress (docs/DOMAIN-SHARED.md, section 5.3).
// No Prisma and no Nest: input is already-loaded data, output is a decision.
import { LessonState } from '../access/access.rules';

/** Section 6: a submission's code is limited to 50 KB. */
export const MAX_CODE_BYTES = 50 * 1024;

/** docs/ARCHITECTURE-BACKEND.md, section 12: 60 submissions a minute per user. */
export const SUBMISSIONS_PER_MINUTE = 60;

/** The key of the lock that makes one user's changes of one lesson's progress go one at a time. */
export function progressLockKey(userId: string, lessonId: string): string {
  return `progress:${userId}:${lessonId}`;
}

export function isCodeTooLarge(code: string): boolean {
  return Buffer.byteLength(code, 'utf8') > MAX_CODE_BYTES;
}

/** A run cannot pass more tests than it has. The rest of the result is trusted (5.3.6). */
export function isConsistentResult(
  testsPassed: number,
  testsTotal: number,
): boolean {
  return testsPassed <= testsTotal;
}

export interface LessonDoneInput {
  /** Exercises of the lesson that are shown to learners. */
  exerciseIds: readonly string[];
  /** Exercises the user has at least one passed submission for. */
  passedExerciseIds: ReadonlySet<string>;
  /** The user pressed "lesson read". Only counts for a lesson without exercises. */
  markedRead: boolean;
}

/**
 * Section 5.3.4: a lesson is completed when all its exercises are passed; a lesson
 * without exercises is completed by the "lesson read" button. The button never
 * replaces exercises: it cannot be used to skip them.
 */
export function isLessonDone(input: LessonDoneInput): boolean {
  if (input.exerciseIds.length === 0) return input.markedRead;
  return input.exerciseIds.every((id) => input.passedExerciseIds.has(id));
}

/** A hint level is 1..number of hints the exercise has. */
export function isValidHintLevel(level: number, hintsCount: number): boolean {
  return Number.isInteger(level) && level >= 1 && level <= hintsCount;
}

/** Whole percent of completed lessons; a course without lessons is 0. */
export function progressPercent(completed: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.round((completed / total) * 100));
}

/** The lesson to continue with: the first one the user can work on right now. */
export function pickContinueLesson<T extends { id: string }>(
  orderedLessons: readonly T[],
  states: ReadonlyMap<string, LessonState>,
): T | null {
  return (
    orderedLessons.find(
      (lesson) => states.get(lesson.id) === LessonState.AVAILABLE,
    ) ?? null
  );
}

/** The lesson after `index` in course order, or null for the last one. */
export function nextLessonOf<T>(
  orderedLessons: readonly T[],
  index: number,
): T | null {
  return orderedLessons[index + 1] ?? null;
}
