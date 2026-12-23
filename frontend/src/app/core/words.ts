import { ClaimKind, ExportFormat, SectionOrigin, Severity, SourceKind } from './models';

const PETITS = [
  'Aucun', 'Un', 'Deux', 'Trois', 'Quatre', 'Cinq', 'Six', 'Sept', 'Huit', 'Neuf', 'Dix',
]; // prettier-ignore

/** « Quatre points attendent », « 12 points attendent ». */
export function enLettres(n: number): string {
  return PETITS[n] ?? String(n);
}

export function pluriel(n: number, un: string, plusieurs = `${un}s`): string {
  return `${n} ${n > 1 ? plusieurs : un}`;
}

export function compterMots(texte: string): number {
  return texte.match(/\S+/g)?.length ?? 0;
}

/** Environ 100 mots par minute sur le poste de référence (ADR-015). */
export function minutes(mots: number | null): number {
  return Math.max(1, Math.round((mots ?? 0) / 100));
}

export function heure(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso)
    .toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    .replace(':', ' h ');
}

export function jour(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
}

export const NATURE: Record<ClaimKind, { nom: string; sens: string }> = {
  sourced: {
    nom: 'Affirmation sourcée',
    sens: 'Cette phrase s’appuie sur un extrait précis d’une source que vous avez approuvée.',
  },
  synthesis: {
    nom: 'Synthèse',
    sens: 'Rapprochement de plusieurs éléments. Aucune source ne l’énonce telle quelle : vérifiez que le raisonnement tient.',
  },
  hypothesis: {
    nom: 'Hypothèse',
    sens: 'Extrapolation assumée. Une hypothèse ne porte pas de citation.',
  },
  limitation: {
    nom: 'Limite',
    sens: 'Limite reconnue du travail ou de la littérature. L’énoncer vous protège devant un jury.',
  },
};

export const GRAVITE: Record<Severity, string> = {
  blocking: 'Bloquante',
  major: 'Majeure',
  minor: 'Mineure',
  suggestion: 'Suggestion',
};

export const ORIGINE: Record<SectionOrigin, string> = {
  generated: 'écrite par le modèle',
  manual: 'modifiée par vous',
  restored: 'reprise d’une version antérieure',
};

export const TYPES_SOURCE: { valeur: SourceKind; nom: string }[] = [
  { valeur: 'article', nom: 'Article relu par les pairs' },
  { valeur: 'preprint', nom: 'Prépublication' },
  { valeur: 'book', nom: 'Ouvrage' },
  { valeur: 'thesis', nom: 'Thèse' },
  { valeur: 'report', nom: 'Rapport' },
  { valeur: 'standard', nom: 'Norme' },
  { valeur: 'other', nom: 'Autre' },
];

export const FORMATS: { valeur: ExportFormat; nom: string }[] = [
  { valeur: 'pdf', nom: 'PDF' },
  { valeur: 'docx', nom: 'Word, pour votre direction de recherche' },
  { valeur: 'html', nom: 'Page web' },
];
