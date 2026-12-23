import { Injectable, computed, inject, signal } from '@angular/core';

import { Api } from '../core/api';
import { Loadable } from '../core/loadable';
import { Claim, DraftSection, ReviewReport, SectionVersion } from '../core/models';
import { ProjectStore } from './project.store';

export interface OpenSection {
  section: DraftSection;
  claims: Claim[];
  versions: SectionVersion[];
  /** Relecture de la version courante, s'il y en a une. */
  review: ReviewReport | null;
}

/** Section ouverte dans le manuscrit : texte, affirmations, versions, relecture. */
@Injectable({ providedIn: 'root' })
export class ManuscriptStore {
  private readonly api = inject(Api);
  private readonly projet = inject(ProjectStore);
  private readonly _nodeId = signal<number | null>(null);
  private readonly _current = new Loadable<OpenSection>();
  private readonly _compared = new Loadable<DraftSection>();
  /** Retouches non enregistrées, par nœud : naviguer ne les perd pas. */
  private readonly _edits = signal<ReadonlyMap<number, string>>(new Map());

  readonly nodeId = this._nodeId.asReadonly();
  readonly current = this._current.data;
  readonly loading = this._current.loading;
  readonly error = this._current.error;
  readonly compared = this._compared.data;
  readonly compareError = this._compared.error;
  readonly node = computed(() => this.projet.nodeById(this._nodeId()));
  readonly edit = computed(() => this._edits().get(this._nodeId() ?? -1) ?? null);
  readonly editedNodes = computed(() => new Set(this._edits().keys()));
  /** Citations retirées du texte sans que l'auteur ait dit ce qu'il en faisait. */
  readonly pendingCitations = computed(() => {
    const vues = new Set<string>();
    return (this.current()?.section.citations ?? []).filter((c) => {
      if (c.verified || c.withdrawn_at || vues.has(c.bibtex_key)) return false;
      vues.add(c.bibtex_key);
      return true;
    });
  });

  reset(): void {
    this._nodeId.set(null);
    this._current.set(null);
    this._compared.set(null);
    this._edits.set(new Map());
  }

  select(nodeId: number | null): void {
    if (nodeId === this._nodeId()) return;
    this._nodeId.set(nodeId);
    this._current.set(null);
    this._compared.set(null);
    void this.reload();
  }

  async reload(): Promise<void> {
    const node = this._nodeId();
    const p = this.projet.id();
    if (node === null) return;
    await this._current.load(async () => {
      const versions = await this.api.versions(p, node);
      if (!versions.length) throw { type: 'not_found', message: 'Section non rédigée.' };
      const id = versions[0].id;
      const [section, claims, reviews] = await Promise.all([
        this.api.section(p, id),
        this.api.claims(p, id),
        this.api.reviews(p, node),
      ]);
      return {
        section,
        claims,
        versions,
        review: reviews.find((r) => r.draft_section_id === id) ?? null,
      };
    });
  }

  startEdit(): void {
    this.setEdit(this.current()?.section.content_qmd ?? '');
  }
  setEdit(texte: string | null): void {
    const node = this._nodeId();
    if (node === null) return;
    this._edits.update((avant) => {
      const apres = new Map(avant);
      if (texte === null) apres.delete(node);
      else apres.set(node, texte);
      return apres;
    });
  }

  async saveEdit(): Promise<void> {
    const texte = this.edit();
    const section = this.current()?.section;
    if (texte === null || !section) return;
    await this.api.saveSection(this.projet.id(), section.id, texte);
    this.setEdit(null);
    await this.refresh();
  }
  async validate(): Promise<void> {
    const section = this.current()?.section;
    if (!section) return;
    await this.api.validateSection(this.projet.id(), section.id);
    await this.refresh();
  }
  async restore(versionId: number): Promise<void> {
    await this.api.restoreSection(this.projet.id(), versionId);
    this._compared.set(null);
    await this.refresh();
  }
  async withdraw(citationId: number): Promise<void> {
    const section = this.current()?.section;
    if (!section) return;
    await this.api.withdrawCitation(this.projet.id(), section.id, citationId);
    await this.refresh();
  }

  compare(versionId: number | null): void {
    this._compared.set(null);
    if (versionId === null) return;
    void this._compared.load(() => this.api.section(this.projet.id(), versionId));
  }

  /** Relit la section et le plan, qui porte son état dans la carte. */
  private async refresh(): Promise<void> {
    await Promise.all([this.reload(), this.projet.reloadPlan()]);
  }
}
