// Source: docs/ARCHITECTURE-BACKEND.md, section 11. Pure functions; the numbers themselves come from SQL.

export enum SortOrder {
  asc = 'asc',
  desc = 'desc',
}

export const OVERVIEW_WINDOW_DAYS = 7;

/** Share of the users who tried an exercise and passed it; null while nobody has tried. */
export function successRate(
  attemptedUsers: number,
  succeededUsers: number,
): number | null {
  if (attemptedUsers <= 0) return null;
  return succeededUsers / attemptedUsers;
}

export function windowStart(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

interface Rated {
  exerciseId: string;
  successRate: number | null;
  attemptedUsers: number;
}

/**
 * Orders exercises by success rate: `asc` puts the hardest first. Exercises nobody has tried
 * have no rate and always go last, whatever the direction. Ties: more attempted users first
 * (a rate from more people means more), then by id so the order never jumps between requests.
 */
export function compareBySuccessRate(
  order: SortOrder,
): (a: Rated, b: Rated) => number {
  const sign = order === SortOrder.asc ? 1 : -1;
  return (a, b) => {
    if (a.successRate === null && b.successRate === null) {
      return a.exerciseId.localeCompare(b.exerciseId);
    }
    if (a.successRate === null) return 1;
    if (b.successRate === null) return -1;
    if (a.successRate !== b.successRate) {
      return sign * (a.successRate - b.successRate);
    }
    if (a.attemptedUsers !== b.attemptedUsers) {
      return b.attemptedUsers - a.attemptedUsers;
    }
    return a.exerciseId.localeCompare(b.exerciseId);
  };
}
