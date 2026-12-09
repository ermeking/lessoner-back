// Pure access rules from docs/DOMAIN-SHARED.md, section 5.
// No Prisma and no Nest here: input is already-loaded data, output is a decision.

export enum LessonState {
  COMPLETED = 'COMPLETED',
  AVAILABLE = 'AVAILABLE',
  LOCKED = 'LOCKED',
  NO_ACCESS = 'NO_ACCESS',
}

export interface CourseAccessInput {
  /** Course is FREE. */
  isFreeCourse: boolean;
  /** The user holds an AccessGrant for the course (always false for a guest). */
  hasGrant: boolean;
}

/** Whether the whole course is open to this reader (section 5.2). */
export function hasCourseAccess(input: CourseAccessInput): boolean {
  return input.isFreeCourse || input.hasGrant;
}

export interface ReadInput extends CourseAccessInput {
  isPreview: boolean;
}

/** Section 5.2: free course or preview lesson — everyone; otherwise only with a grant. */
export function canReadLesson(input: ReadInput): boolean {
  return hasCourseAccess(input) || input.isPreview;
}

export interface OrderInput {
  /** First lesson of the course in order. */
  isFirstInCourse: boolean;
  /** The lesson right before it in the course is completed. */
  previousCompleted: boolean;
}

/** Section 5.3.3: a submission counts only for a readable lesson that is open in order. */
export function canSubmit(input: ReadInput & OrderInput): boolean {
  return (
    canReadLesson(input) && (input.isFirstInCourse || input.previousCompleted)
  );
}

export interface LessonStateInput extends ReadInput, OrderInput {
  isCompleted: boolean;
}

/** Section 5.4: state of a lesson for a signed-in user. */
export function getLessonState(input: LessonStateInput): LessonState {
  if (input.isCompleted) return LessonState.COMPLETED;
  if (!canReadLesson(input)) return LessonState.NO_ACCESS;
  if (input.isFirstInCourse || input.previousCompleted)
    return LessonState.AVAILABLE;
  return LessonState.LOCKED;
}

export interface SolutionInput {
  hasPassedSubmission: boolean;
  openedHints: number;
  totalHints: number;
}

/** Section 5.3.5: after a passed submission or after every hint is opened. */
export function canSeeSolution(input: SolutionInput): boolean {
  return input.hasPassedSubmission || input.openedHints >= input.totalHints;
}

export interface OrderableLesson {
  id: string;
  position: number;
  module: { position: number };
}

/** Section 5.3.3: order lessons by module position, then by lesson position. */
export function orderCourseLessons<T extends OrderableLesson>(
  lessons: readonly T[],
): T[] {
  return [...lessons].sort(
    (a, b) => a.module.position - b.module.position || a.position - b.position,
  );
}

/**
 * States for every lesson of a course in order. `completedIds` holds the user's
 * completed lessons; `lessons` must already be ordered (orderCourseLessons).
 */
export function getCourseLessonStates(
  lessons: readonly { id: string; isPreview: boolean }[],
  course: CourseAccessInput,
  completedIds: ReadonlySet<string>,
): Map<string, LessonState> {
  const states = new Map<string, LessonState>();
  lessons.forEach((lesson, index) => {
    const previous = lessons[index - 1];
    states.set(
      lesson.id,
      getLessonState({
        ...course,
        isPreview: lesson.isPreview,
        isFirstInCourse: index === 0,
        previousCompleted: previous ? completedIds.has(previous.id) : false,
        isCompleted: completedIds.has(lesson.id),
      }),
    );
  });
  return states;
}
