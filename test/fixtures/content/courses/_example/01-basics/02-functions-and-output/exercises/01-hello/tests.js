test({ ru: 'В консоль что-то выведено', en: 'Something is printed to the console' }, () => {
  expect(output().length > 0).toBe(true);
});

test({ ru: 'Выведен точный текст приветствия', en: 'The exact greeting is printed' }, () => {
  expect(output()).toContain('Hello, World!');
});
