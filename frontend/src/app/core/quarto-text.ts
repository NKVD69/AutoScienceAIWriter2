import { Claim, ClaimKind } from './models';

/** Un morceau de texte affichable. Jamais de HTML : tout passe par l'interpolation. */
export interface Piece {
  type: 'text' | 'strong' | 'em' | 'code' | 'cite';
  text: string;
  /** Clés d'une citation. */
  keys?: string[];
}

export interface Segment {
  claimId: number | null;
  kind: ClaimKind | null;
  pieces: Piece[];
}

export interface Block {
  type: 'paragraph' | 'heading' | 'item' | 'figure' | 'raw';
  segments: Segment[];
}

interface Placed extends Piece {
  start: number;
  end: number;
}

const CITATION = String.raw`\[[^\]\n]*@[^\]\n]*\]|(?<![\w@])@[A-Za-z][\w:.-]*\w`;
const INLINE = new RegExp(
  [
    `(?<cite>${CITATION})`,
    String.raw`\*\*(?<strong>[^*\n]+)\*\*`,
    String.raw`(?<!\*)\*(?<em>[^*\n]+)\*(?!\*)`,
    '`(?<code>[^`\\n]+)`',
  ].join('|'),
  'g',
);
const KEY = /@([A-Za-z][\w:.-]*\w)/g;
const CROSSREF = /^(fig|tbl|eq|sec|lst|thm)-/;
const FIGURE = /^!\[(?<caption>[^\]]*)\]\([^)]*\)(\{[^}]*\})?$/;

/** Clés de citation d'un passage, renvois internes (`@fig-…`) exclus. */
export function keysOf(texte: string): string[] {
  return [...texte.matchAll(KEY)].map((m) => m[1]).filter((k) => !CROSSREF.test(k));
}

function inline(texte: string, base: number): Placed[] {
  const pieces: Placed[] = [];
  let position = 0;
  const texteNu = (jusque: number) => {
    if (jusque > position) {
      pieces.push({
        type: 'text',
        text: texte.slice(position, jusque),
        start: base + position,
        end: base + jusque,
      });
    }
  };
  for (const m of texte.matchAll(INLINE)) {
    texteNu(m.index);
    const g = m.groups ?? {};
    const place = { start: base + m.index, end: base + m.index + m[0].length };
    if (g['cite'] !== undefined) {
      const keys = keysOf(m[0]);
      pieces.push(
        keys.length
          ? { type: 'cite', text: m[0], keys, ...place }
          : { type: 'text', text: m[0], ...place },
      );
    } else {
      const type = g['strong'] !== undefined ? 'strong' : g['em'] !== undefined ? 'em' : 'code';
      pieces.push({ type, text: g[type] ?? '', ...place });
    }
    position = m.index + m[0].length;
  }
  texteNu(texte.length);
  return pieces;
}

/** Coupe le texte nu aux bornes des affirmations, puis regroupe par affirmation. */
function segments(pieces: Placed[], claims: Claim[]): Segment[] {
  const resultat: Segment[] = [];
  const ajouter = (claim: Claim | null, piece: Piece) => {
    const dernier = resultat.at(-1);
    if (dernier && dernier.claimId === (claim?.id ?? null)) dernier.pieces.push(piece);
    else resultat.push({ claimId: claim?.id ?? null, kind: claim?.kind ?? null, pieces: [piece] });
  };
  const contenant = (p: number) =>
    claims.find((c) => c.start !== null && c.end !== null && c.start <= p && p < c.end) ?? null;

  for (const { start, end, ...piece } of pieces) {
    if (piece.type !== 'text') {
      ajouter(contenant(start), piece);
      continue;
    }
    let debut = start;
    while (debut < end) {
      const claim = contenant(debut);
      const borne = claim
        ? (claim.end ?? end)
        : Math.min(end, ...claims.map((c) => c.start ?? end).filter((s) => s > debut));
      const fin = Math.min(end, borne);
      ajouter(claim, { type: 'text', text: piece.text.slice(debut - start, fin - start) });
      debut = fin;
    }
  }
  return resultat;
}

/**
 * Rend le Quarto d'une section en blocs lisibles.
 *
 * Volontairement partiel : titres, listes, emphase, citations, figures. Le reste
 * (tableaux, encadrés, équations) est montré tel quel plutôt que mal interprété.
 * Le rendu fidèle est celui de l'export.
 */
export function renderQuarto(contenu: string, claims: Claim[]): Block[] {
  const blocs: Block[] = [];
  const bloc = (type: Block['type'], texte: string, base: number) =>
    blocs.push({ type, segments: segments(inline(texte, base), claims) });
  const brut = (type: Block['type'], text: string) =>
    blocs.push({
      type,
      segments: [{ claimId: null, kind: null, pieces: [{ type: 'text', text }] }],
    });

  for (const m of contenu.matchAll(/(?:[^\n]*\S[^\n]*(?:\n|$))+/g)) {
    const texte = m[0].trimEnd();
    const lignes = texte.split('\n');
    const figure = FIGURE.exec(texte.trim());
    if (figure) {
      brut('figure', figure.groups?.['caption'] || 'Figure sans légende');
    } else if (/^\s*(:::|\$\$|```|\||\{\{)/.test(texte)) {
      brut('raw', texte);
    } else if (/^#{1,6}\s/.test(texte)) {
      const prefixe = /^#+\s+/.exec(lignes[0])?.[0].length ?? 0;
      const titre = lignes[0].replace(/\s*\{[^}]*\}\s*$/, '');
      bloc('heading', titre.slice(prefixe), m.index + prefixe);
      if (lignes.length > 1) {
        const suite = lignes[0].length + 1;
        bloc('paragraph', texte.slice(suite), m.index + suite);
      }
    } else if (lignes.every((l) => /^\s*([-*+]|\d+[.)])\s/.test(l))) {
      let base = m.index;
      for (const ligne of lignes) {
        const prefixe = /^\s*([-*+]|\d+[.)])\s+/.exec(ligne)?.[0].length ?? 0;
        bloc('item', ligne.slice(prefixe), base + prefixe);
        base += ligne.length + 1;
      }
    } else {
      bloc('paragraph', texte, m.index);
    }
  }
  return blocs;
}
