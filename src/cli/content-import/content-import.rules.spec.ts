import {
  contentHash,
  decide,
  mediaFileName,
  rewriteAssetLinks,
  statusAfterImport,
} from './content-import.rules';

describe('contentHash', () => {
  it('не зависит от порядка ключей, но зависит от значений', () => {
    expect(contentHash({ a: 1, b: ['x'] })).toBe(
      contentHash({ b: ['x'], a: 1 }),
    );
    expect(contentHash({ a: 1 })).not.toBe(contentHash({ a: 2 }));
    expect(contentHash({ a: 1, b: undefined })).toBe(contentHash({ a: 1 }));
  });
});

describe('decide', () => {
  const row = (contentHash: string | null, isPublished: boolean) => ({
    contentHash,
    isPublished,
  });

  it.each([
    ['нет в БД', null, false, 'created'],
    ['нет в БД, --force', null, true, 'created'],
    ['не изменилось', row('new', false), false, 'unchanged'],
    ['опубликовано, не изменилось', row('new', true), true, 'unchanged'],
    ['изменилось', row('old', false), false, 'updated'],
    ['создано в админке', row(null, false), false, 'updated'],
    ['опубликовано и изменилось', row('old', true), false, 'protected'],
    ['создано в админке, опубликовано', row(null, true), false, 'protected'],
    ['опубликовано, --force', row('old', true), true, 'updated'],
  ])('%s → %s', (_name, existing, force, expected) => {
    expect(decide(existing, 'new', force)).toBe(expected);
  });
});

describe('statusAfterImport', () => {
  it.each([
    [null, 'REVIEW'],
    ['DRAFT', 'REVIEW'],
    ['REVIEW', 'REVIEW'],
    ['PUBLISHED', 'PUBLISHED'],
  ] as const)('%s → %s', (current, expected) => {
    expect(statusAfterImport(current)).toBe(expected);
  });
});

describe('mediaFileName', () => {
  it('имя меняется вместе с содержимым', () => {
    const name = mediaFileName('my.scheme.PNG', Buffer.from('a'));
    expect(name).toMatch(/^my\.scheme-[0-9a-f]{8}\.png$/);
    expect(mediaFileName('my.scheme.PNG', Buffer.from('a'))).toBe(name);
    expect(mediaFileName('my.scheme.PNG', Buffer.from('b'))).not.toBe(name);
  });
});

describe('rewriteAssetLinks', () => {
  const rewrite = (text: string) =>
    rewriteAssetLinks(text, (name) =>
      name === 'a.png' ? '/media/a-1.png' : null,
    );

  it.each([
    ['картинка', '![x](./assets/a.png)', '![x](/media/a-1.png)'],
    [
      'две в строке',
      '![x](./assets/a.png) ![y](./assets/a.png "t")',
      '![x](/media/a-1.png) ![y](/media/a-1.png "t")',
    ],
    ['сноска', '[x]: ./assets/a.png', '[x]: /media/a-1.png'],
    ['файла нет', '![x](./assets/b.png)', '![x](./assets/b.png)'],
    [
      'другой адрес',
      '![x](https://a.kg/assets/a.png)',
      '![x](https://a.kg/assets/a.png)',
    ],
    ['обычный текст', 'файл ./assets/a.png', 'файл ./assets/a.png'],
  ])('%s', (_name, text, expected) => {
    expect(rewrite(text)).toBe(expected);
  });

  it('блоки кода не меняются, текст после них — меняется', () => {
    const image = '![x](./assets/a.png)';
    const code = `\`\`\`\`text\n${image}\n\`\`\`\n${image}\n\`\`\`\``;
    expect(rewrite(`${code}\n${image}`)).toBe(`${code}\n![x](/media/a-1.png)`);
  });
});
