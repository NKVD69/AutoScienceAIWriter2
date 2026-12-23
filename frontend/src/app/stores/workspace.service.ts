import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

import { Job } from '../core/models';
import { DeliveryStore } from './delivery.store';
import { ManuscriptStore } from './manuscript.store';
import { ProjectStore } from './project.store';
import { QueueStore } from './queue.store';
import { SourcesStore } from './sources.store';

export type Space = 'aujourdhui' | 'sources' | 'manuscrit' | 'livraison';

/**
 * Ouvre un projet dans tous les stores, et mène d'un espace à l'autre.
 *
 * En disposition libre, les espaces sont des panneaux : `go` y met un panneau en
 * avant au lieu de changer d'adresse.
 */
@Injectable({ providedIn: 'root' })
export class Workspace {
  private readonly router = inject(Router);
  private readonly project = inject(ProjectStore);
  private readonly queue = inject(QueueStore);
  private readonly sources = inject(SourcesStore);
  private readonly manuscript = inject(ManuscriptStore);
  private readonly delivery = inject(DeliveryStore);
  private readonly _focus = signal<((space: Space) => void) | null>(null);

  constructor() {
    this.queue.onFinished((job) => this.refreshAfter(job));
  }

  open(id: number): void {
    if (id !== this.project.id()) this.manuscript.reset();
    this.project.open(id);
    this.sources.open(id);
    this.queue.open(id);
    this.delivery.open(id);
  }

  /** `null` : retour aux adresses. */
  usePanels(focus: ((space: Space) => void) | null): void {
    this._focus.set(focus);
  }

  go(space: Space, node: number | null = null): void {
    const focus = this._focus();
    if (space === 'manuscrit' && (focus || node === null)) this.manuscript.select(node);
    if (focus) {
      focus(space);
      return;
    }
    const chemin: (string | number)[] = ['/projets', this.project.id(), space];
    if (node !== null) chemin.push(node);
    void this.router.navigate(chemin);
  }

  private refreshAfter(job: Job): void {
    if (job.request.kind === 'ingest') void this.sources.reload();
    else if (job.request.kind !== 'export') void this.project.reloadPlan();
    if (job.node_id !== null && job.node_id === this.manuscript.nodeId()) {
      void this.manuscript.reload();
    }
    void this.delivery.reload();
  }
}
