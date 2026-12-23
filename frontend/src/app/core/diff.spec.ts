import { diffWords } from './diff';

describe('diffWords', () => {
  it('marque les mots changés, et eux seuls', () => {
    expect(diffWords('le rein filtre moins', 'le rein filtre plus')).toEqual([
      { type: 'same', text: 'le rein filtre' },
      { type: 'removed', text: ' moins' },
      { type: 'added', text: ' plus' },
    ]);
  });

  it('reconstitue la nouvelle version', () => {
    const apres = 'a c d\n\ne b';
    const parts = diffWords('a b c e', apres) ?? [];
    expect(
      parts
        .filter((p) => p.type !== 'removed')
        .map((p) => p.text)
        .join(''),
    ).toBe(apres);
  });

  it('renonce plutôt que de bloquer la page', () => {
    const long = (mot: string) => Array.from({ length: 4000 }, (_, i) => `${mot}${i}`).join(' ');
    expect(diffWords(long('a'), long('b'))).toBeNull();
  });
});
