import type { ReportStatus } from '../../generated/prisma/client.js';

// Source: docs/ROADMAP-BACKEND.md (API-11), docs/DOMAIN-SHARED.md (ProblemReport). Pure functions.

/** Not more than five reports an hour from one user. */
export const REPORTS_PER_HOUR = 5;
export const REPORT_WINDOW_MS = 60 * 60 * 1000;

export function isReportLimitReached(reportsInLastHour: number): boolean {
  return reportsInLastHour >= REPORTS_PER_HOUR;
}

/** The key of the lock that makes one user's reports be counted and stored one at a time. */
export function reportLockKey(userId: string): string {
  return `report:${userId}`;
}

export interface Resolution {
  resolvedById: string | null;
  resolvedAt: Date | null;
}

/**
 * Who closed a report and when. OPEN has nobody; RESOLVED and DISMISSED remember the person
 * who made the decision. Setting the status a report already has changes nothing, so a repeated
 * request does not rewrite who handled it.
 */
export function resolutionFor(
  current: Resolution & { status: ReportStatus },
  next: ReportStatus,
  actorId: string,
  now: Date,
): Resolution {
  if (next === current.status) {
    return {
      resolvedById: current.resolvedById,
      resolvedAt: current.resolvedAt,
    };
  }
  if (next === 'OPEN') return { resolvedById: null, resolvedAt: null };
  return { resolvedById: actorId, resolvedAt: now };
}
