test({ ru: 'Функция sum объявлена', en: 'Function sum is declared' }, () => {
  expect(typeof sum).toBe('function');
});

test({ ru: 'Складывает положительные числа', en: 'Adds positive numbers' }, () => {
  expect(sum(2, 3)).toBe(5);
});

test({ ru: 'Складывает отрицательные числа', en: 'Adds negative numbers' }, () => {
  expect(sum(-2, -3)).toBe(-5);
});

test({ ru: 'Складывает дробные числа', en: 'Adds decimal numbers' }, () => {
  expect(sum(0.1, 0.2)).toBeCloseTo(0.3);
});
