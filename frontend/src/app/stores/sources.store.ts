import { Injectable, computed, inject, signal } from '@angular/core';

import { Api } from '../core/api';
import { toApiError } from '../core/api-error';
import { Loadable } from '../core/loadable';
import { SourceDocument, SourceUpdate } from '../core/models';

export interface ImportResult {
  name: string;
  outcome: 'added' | 'duplicate' | 'failed';
  message: string;
}

@Injectable({ providedIn: 'root' })
export class SourcesStore {
  private readonly api = inject(Api);
  private readonly _sources = new Loadable<SourceDocument[]>();
  private readonly _imports = signal<ImportResult[]>([]);
  private readonly _importing = signal<string | null>(null);
  private projet = 0;

  readonly all = computed(() => this._sources.data() ?? []);
  readonly loaded = computed(() => this._sources.data() !== null);
  readonly loading = this._sources.loading;
  readonly error = this._sources.error;
  readonly imports = this._imports.asReadonly();
  readonly importing = this._importing.asReadonly();

  readonly toCheck = computed(() => this.all().filter((s) => !s.approved_at));
  readonly approved = computed(() => this.all().filter((s) => s.approved_at));
  readonly toIndex = computed(() => this.approved().filter((s) => s.chunk_count === 0));
  readonly indexed = computed(() => this.approved().filter((s) => s.chunk_count > 0));

  open(projet: number): void {
    this.projet = projet;
    this._sources.set(null);
    this._imports.set([]);
    void this.reload();
  }

  reload(): Promise<void> {
    return this._sources.load(() => this.api.sources(this.projet));
  }

  byId(id: number): SourceDocument | null {
    return this.all().find((s) => s.id === id) ?? null;
  }

  async importFiles(fichiers: File[]): Promise<void> {
    const projet = this.projet;
    this._imports.set([]);
    for (const fichier of fichiers) {
      this._importing.set(fichier.name);
      let resultat: ImportResult;
      try {
        const source = await this.api.importSource(projet, fichier);
        resultat = source.duplicate
          ? { name: fichier.name, outcome: 'duplicate', message: 'déjà dans vos sources' }
          : { name: fichier.name, outcome: 'added', message: 'ajouté' };
      } catch (cause) {
        resultat = { name: fichier.name, outcome: 'failed', message: toApiError(cause).message };
      }
      if (projet !== this.projet) break;
      this._imports.update((liste) => [...liste, resultat]);
    }
    this._importing.set(null);
    await this.reload();
  }

  async update(id: number, corps: SourceUpdate): Promise<void> {
    this.replace(await this.api.updateSource(this.projet, id, corps));
  }
  async approve(id: number): Promise<void> {
    this.replace(await this.api.approveSource(this.projet, id));
  }
  async discard(id: number): Promise<void> {
    await this.api.deleteSource(this.projet, id);
    this._sources.set(this.all().filter((s) => s.id !== id));
  }

  private replace(source: SourceDocument): void {
    this._sources.set(this.all().map((s) => (s.id === source.id ? source : s)));
  }
}
