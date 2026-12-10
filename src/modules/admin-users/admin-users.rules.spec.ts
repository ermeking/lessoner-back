import { canBlockUser, canGrantCourse } from './admin-users.rules';

describe('canBlockUser', () => {
  it('другого пользователя блокировать можно', () => {
    expect(canBlockUser('admin-id', 'student-id')).toBe(true);
  });

  it('себя — нельзя', () => {
    expect(canBlockUser('admin-id', 'admin-id')).toBe(false);
  });
});

describe('canGrantCourse', () => {
  it.each([
    ['PAID', true],
    ['FREE', false],
  ] as const)('курс %s: %s', (access, expected) => {
    expect(canGrantCourse(access)).toBe(expected);
  });
});
