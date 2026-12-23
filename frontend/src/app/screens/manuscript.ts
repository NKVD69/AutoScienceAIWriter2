import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';

import { Action } from '../core/action';
import { sourceFileUrl } from '../core/api';
import { diffWords } from '../core/diff';
import { Claim, ClaimSource, SectionVersion } from '../core/models';
import { NumberedNode } from '../core/plan-tree';
import { Piece, renderQuarto } from '../core/quarto-text';
import {
  GRAVITE,
  NATURE,
  ORIGINE,
  compterMots,
  heure,
  jour,
  minutes,
  pluriel,
} from '../core/words';
import { HumanGate } from '../shared/human-gate';
import { Notice } from '../shared/notice';
import { ManuscriptStore } from '../stores/manuscript.store';
import { ProjectStore } from '../stores/project.store';
import { QueueStore } from '../stores/queue.store';
import { SourcesStore } from '../stores/sources.store';
import { Workspace } from '../stores/workspace.service';
import { PlanEditor } from './plan-editor';

type Volet = 'phrase' | 'remarques' | 'versions' | 'reecrire';

const RANG_GRAVITE = ['blocking', 'major', 'minor', 'suggestion'];

@Component({
  selector: 'app-manuscript',
  imports: [FormsModule, HumanGate, Notice, PlanEditor],
  templateUrl: './manuscript.html',
  styleUrl: './manuscript.css',
})
export class Manuscript {
  protected readonly projet = inject(ProjectStore);
  protected readonly store = inject(ManuscriptStore);
  protected readonly file = inject(QueueStore);
  protected readonly espace = inject(Workspace);
  private readonly sources = inject(SourcesStore);
  protected readonly geste = new Action();
  private readonly cote = viewChild<ElementRef<HTMLElement>>('cote');

  protected readonly natures = NATURE;
  protected readonly genres = ['sourced', 'synthesis', 'hypothesis', 'limitation'] as const;
  protected readonly gravite = GRAVITE;
  protected readonly origine = ORIGINE;
  protected readonly pluriel = pluriel;
  protected readonly minutes = minutes;

  private readonly sectionId = computed(() => this.store.current()?.section.id ?? null);
  // Une autre section : le volet et la phrase choisie repartent de zéro.
  protected readonly volet = linkedSignal<number | null, Volet>({
    source: this.store.nodeId,
    computation: () => 'phrase',
  });
  private readonly choisie = linkedSignal<number | null, number | null>({
    source: this.sectionId,
    computation: () => null,
  });
  protected readonly consigne = signal('');
  protected readonly avecRemarques = signal(true);

  protected readonly travail = computed(() => {
    const node = this.store.nodeId();
    return node === null ? null : this.file.find({ node });
  });
  protected readonly blocs = computed(() => {
    const ouverte = this.store.current();
    return ouverte ? renderQuarto(ouverte.section.content_qmd, ouverte.claims) : [];
  });
  protected readonly mots = computed(() =>
    compterMots(this.store.edit() ?? this.store.current()?.section.content_qmd ?? ''),
  );
  protected readonly phrase = computed<Claim | null>(
    () => this.store.current()?.claims.find((c) => c.id === this.choisie()) ?? null,
  );
  /** Affirmations du modèle qui ne figurent pas mot pour mot dans le texte. */
  protected readonly horsTexte = computed(
    () => this.store.current()?.claims.filter((c) => c.start === null) ?? [],
  );
  protected readonly remarques = computed(() =>
    [...(this.store.current()?.review?.findings ?? [])].sort(
      (a, b) => RANG_GRAVITE.indexOf(a.severity) - RANG_GRAVITE.indexOf(b.severity),
    ),
  );
  protected readonly importantes = computed(
    () => this.remarques().filter((r) => ['blocking', 'major'].includes(r.severity)).length,
  );
  protected readonly differences = computed(() => {
    const ancienne = this.store.compared();
    const actuelle = this.store.current()?.section;
    return ancienne && actuelle ? diffWords(ancienne.content_qmd, actuelle.content_qmd) : null;
  });

  protected readonly engagement = computed(() => {
    const bloquantes = this.remarques().filter((r) => r.severity === 'blocking').length;
    const base = 'Valider signifie que vous assumez le contenu de cette section.';
    if (this.store.pendingCitations().length) return `${base} Une citation reste à régler.`;
    return bloquantes
      ? `${base} ${pluriel(bloquantes, 'remarque bloquante reste ouverte', 'remarques bloquantes restent ouvertes')}.`
      : base;
  });

  constructor() {
    // Le navigateur prévient avant de fermer la page sur une retouche.
    const prevenir = (e: BeforeUnloadEvent) => {
      if (this.store.editedNodes().size) e.preventDefault();
    };
    addEventListener('beforeunload', prevenir);
    inject(DestroyRef).onDestroy(() => removeEventListener('beforeunload', prevenir));
  }

  protected etat({ node }: NumberedNode): string {
    if (this.store.editedNodes().has(node.id)) return 'Retouche non enregistrée';
    const travail = this.file.find({ node: node.id });
    if (travail) return travail.status === 'running' ? 'En cours' : 'Dans la file';
    if (node.section_status === 'VALIDATED') return 'Validée';
    if (node.section_status) return node.quality_score === null ? 'Rédigée' : 'Relue, à décider';
    return 'À rédiger';
  }

  /** « (Lindqvist et al., 2023) » plutôt que la clé interne. */
  protected citation(piece: Piece): string {
    const citations = this.store.current()?.section.citations ?? [];
    const noms = (piece.keys ?? []).map((cle) => {
      const source = this.sources.byId(
        citations.find((c) => c.bibtex_key === cle)?.source_id ?? -1,
      );
      return source ? this.reference(source) : `${cle} : source inconnue`;
    });
    return `(${noms.join(' ; ')})`;
  }
  protected reference(s: { authors: string | null; year: number | null; title: string }): string {
    const auteurs = (s.authors ?? '')
      .split(/;| and /)
      .map((a) => a.trim())
      .filter(Boolean);
    const nom = auteurs[0]?.split(',')[0] ?? s.title.split(/\s+/).slice(0, 4).join(' ');
    return `${nom}${auteurs.length > 1 ? ' et al.' : ''}, ${s.year ?? 'sans date'}`;
  }
  protected referenceDe(sourceId: number): string {
    const source = this.sources.byId(sourceId);
    return source ? this.reference(source) : 'Source';
  }
  protected pages(s: ClaimSource): string {
    if (s.page_start === null) return '';
    return s.page_end && s.page_end !== s.page_start
      ? `, pages ${s.page_start} à ${s.page_end}`
      : `, page ${s.page_start}`;
  }
  protected lienSource(s: ClaimSource): string {
    return sourceFileUrl(this.projet.id(), s.source_id, s.page_start);
  }
  protected date(v: SectionVersion): string {
    return v.generated_at ? `${jour(v.generated_at)}, ${heure(v.generated_at)}` : '';
  }

  protected choisir(claimId: number | null): void {
    if (claimId === null) return;
    this.choisie.set(claimId);
    this.volet.set('phrase');
    // Écran étroit : l'explication est sous le texte, on y conduit.
    if (matchMedia('(max-width: 1080px)').matches) {
      this.cote()?.nativeElement.scrollIntoView({ block: 'start' });
    }
  }
  protected ouvrirVersions(): void {
    this.volet.set('versions');
    const precedente = this.store.current()?.versions[1];
    if (precedente && !this.store.compared()) this.store.compare(precedente.id);
  }

  protected rediger(): void {
    const node_id = this.store.nodeId();
    if (node_id !== null) void this.geste.run(() => this.file.submit({ kind: 'draft', node_id }));
  }
  protected reecrire(): void {
    const node_id = this.store.nodeId();
    if (node_id === null) return;
    void this.geste
      .run(() =>
        this.file.submit({
          kind: 'draft',
          node_id,
          use_findings: this.avecRemarques() && this.importantes() > 0,
          instructions: this.consigne().trim() || null,
        }),
      )
      .then((ok) => {
        if (!ok) return;
        this.consigne.set('');
        this.volet.set('phrase');
      });
  }
  protected relire(): void {
    const section_id = this.sectionId();
    if (section_id !== null)
      void this.geste.run(() => this.file.submit({ kind: 'review', section_id }));
  }
  protected enregistrer(): void {
    void this.geste.run(() => this.store.saveEdit());
  }
  protected reprendre(versionId: number): void {
    void this.geste
      .run(() => this.store.restore(versionId))
      .then((ok) => ok && this.volet.set('phrase'));
  }
  protected retirer(citationId: number): void {
    void this.geste.run(() => this.store.withdraw(citationId));
  }
  protected readonly valider = () => this.store.validate();
}

/** Le manuscrit à une adresse : la section vient du segment `:noeud`. */
@Component({
  selector: 'app-manuscript-route',
  imports: [Manuscript],
  template: '<app-manuscript />',
})
export class ManuscriptRoute {
  private readonly store = inject(ManuscriptStore);
  readonly noeud = input<string>();

  constructor() {
    effect(() => {
      const id = this.noeud() ? Number(this.noeud()) : null;
      untracked(() => this.store.select(id));
    });
  }
}
