import { Claim } from './models';
import { keysOf, renderQuarto } from './quarto-text';

const affirmation = (id: number, start: number | null, end: number | null): Claim => ({
  id,
  ordinal: id,
  kind: 'sourced',
  text: '',
  start,
  end,
  citation_keys: [],
  sources: [],
});
const texte = (blocs: ReturnType<typeof renderQuarto>) =>
  blocs.map((b) => b.segments.map((s) => s.pieces.map((p) => p.text).join('')).join(''));

describe('renderQuarto', () => {
  it('rattache la citation à l’affirmation qui la contient', () => {
    const contenu = 'Avant. Le rein filtre moins [@src1_2021_rein]. Après.';
    const [bloc] = renderQuarto(contenu, [affirmation(7, 7, 46)]);
    expect(bloc.segments.map((s) => s.claimId)).toEqual([null, 7, null]);
    expect(bloc.segments[1].pieces.map((p) => p.type)).toEqual(['text', 'cite', 'text']);
    expect(texte([bloc])).toEqual([contenu]);
  });

  it('ne perd aucun caractère quand les affirmations se touchent', () => {
    const [bloc] = renderQuarto('abcdef', [affirmation(1, 0, 3), affirmation(2, 3, 6)]);
    expect(bloc.segments.map((s) => s.pieces[0].text)).toEqual(['abc', 'def']);
  });

  it('ignore une affirmation qui n’est pas repérée dans le texte', () => {
    const [bloc] = renderQuarto('Une phrase.', [affirmation(1, null, null)]);
    expect(bloc.segments).toHaveLength(1);
    expect(bloc.segments[0].claimId).toBeNull();
  });

  it('distingue titres, listes, figures et blocs laissés tels quels', () => {
    const blocs = renderQuarto(
      '## Titre {#sec-a}\n\n- un\n- deux\n\n![Légende](a.png){#fig-a}\n\n::: note\nx\n:::',
      [],
    );
    expect(blocs.map((b) => b.type)).toEqual(['heading', 'item', 'item', 'figure', 'raw']);
    expect(texte(blocs).slice(0, 4)).toEqual(['Titre', 'un', 'deux', 'Légende']);
  });

  it('laisse le HTML à l’état de texte', () => {
    expect(texte(renderQuarto('<img src=x onerror=alert(1)>', []))).toEqual([
      '<img src=x onerror=alert(1)>',
    ]);
  });
});

describe('keysOf', () => {
  it('écarte les renvois internes', () => {
    expect(keysOf('[@src1_2021_a; @src2_2019_b] et @fig-courbe')).toEqual([
      'src1_2021_a',
      'src2_2019_b',
    ]);
  });
});
