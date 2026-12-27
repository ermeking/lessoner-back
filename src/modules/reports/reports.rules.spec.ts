import type { ReportStatus } from '../../generated/prisma/client.js';
import {
  isReportLimitReached,
  REPORTS_PER_HOUR,
  reportLockKey,
  resolutionFor,
} from './reports.rules';

describe('isReportLimitReached: не больше 5 обращений в час', () => {
  it.each([
    [0, false],
    [4, false],
    [5, true],
    [6, true],
  ])('уже отправлено %i → лимит исчерпан: %s', (count, reached) => {
    expect(isReportLimitReached(count)).toBe(reached);
  });

  it('лимит — пять', () => {
    expect(REPORTS_PER_HOUR).toBe(5);
  });
});

describe('reportLockKey', () => {
  it('зависит от пользователя', () => {
    expect(reportLockKey('a')).not.toBe(reportLockKey('b'));
    expect(reportLockKey('a')).toBe(reportLockKey('a'));
  });
});

describe('resolutionFor: кто и когда закрыл обращение', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const before = new Date('2026-12-09T08:00:00Z');
  const open = {
    status: 'OPEN' as ReportStatus,
    resolvedById: null,
    resolvedAt: null,
  };
  const resolved = {
    status: 'RESOLVED' as ReportStatus,
    resolvedById: 'old-editor',
    resolvedAt: before,
  };

  it.each(['RESOLVED', 'DISMISSED'] as const)(
    'OPEN → %s запоминает редактора и время',
    (next) => {
      expect(resolutionFor(open, next, 'editor', now)).toEqual({
        resolvedById: 'editor',
        resolvedAt: now,
      });
    },
  );

  it('повторное открытие стирает автора решения', () => {
    expect(resolutionFor(resolved, 'OPEN', 'editor', now)).toEqual({
      resolvedById: null,
      resolvedAt: null,
    });
  });

  it('тот же статус ничего не перезаписывает', () => {
    expect(resolutionFor(resolved, 'RESOLVED', 'editor', now)).toEqual({
      resolvedById: 'old-editor',
      resolvedAt: before,
    });
    expect(resolutionFor(open, 'OPEN', 'editor', now)).toEqual({
      resolvedById: null,
      resolvedAt: null,
    });
  });

  it('смена решения RESOLVED → DISMISSED обновляет автора и время', () => {
    expect(resolutionFor(resolved, 'DISMISSED', 'editor', now)).toEqual({
      resolvedById: 'editor',
      resolvedAt: now,
    });
  });
});
