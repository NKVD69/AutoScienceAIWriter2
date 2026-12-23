import { Component, computed, inject } from '@angular/core';

import { Action } from '../core/action';
import { Job } from '../core/models';
import { heure, minutes } from '../core/words';
import { Notice } from '../shared/notice';
import { ProjectStore } from '../stores/project.store';
import { QueueStore } from '../stores/queue.store';

const NATURE_TRAVAIL: Record<Job['request']['kind'], string> = {
  plan: 'Préparation du plan',
  draft: 'Rédaction',
  review: 'Relecture',
  ingest: 'Lecture et indexation',
  export: 'Production du document',
};

/** Ce que fait la machine, ce qui attend, et de quoi l'arrêter. */
@Component({
  selector: 'app-queue-panel',
  imports: [Notice],
  template: `
    <h2>{{ file.running().length ? 'La machine travaille' : 'La machine est libre' }}</h2>

    @if (projet.modelMissing()) {
      <p class="alerte">
        Le moteur de rédaction ne répond pas. Démarrez LM Studio ou Ollama : sans lui, ni plan, ni
        rédaction, ni relecture.
        <button type="button" class="lien" (click)="projet.reloadCapabilities()">Vérifier</button>
      </p>
    }
    @if (file.busyElsewhere()) {
      <p class="discret">Elle termine d’abord un travail d’un autre mémoire.</p>
    }

    @for (job of file.running(); track job.id) {
      <article>
        <div class="fort">{{ job.label }}</div>
        <div class="discret">
          {{ nature[job.request.kind] }}, commencée à {{ heure(job.started_at) }}
        </div>
        @if (job.request.kind === 'draft') {
          <ol>
            <li [class.fait]="job.step === 'reviewing'" [class.actif]="job.step === 'writing'">
              Écriture : {{ job.words }} mots sur {{ job.target_words }} visés
              @if (job.attempt > 1) {
                (essai {{ job.attempt }} sur 3 : le précédent n’a pas passé les contrôles)
              }
            </li>
            <li [class.actif]="job.step === 'reviewing'">Relecture</li>
          </ol>
        } @else if (job.request.kind === 'ingest') {
          <p>{{ avancement(job) }}</p>
        }
        <button type="button" class="lien" [disabled]="geste.busy()" (click)="arreter(job)">
          Arrêter
        </button>
      </article>
    } @empty {
      <p class="discret">Choisissez une section dans la carte pour lancer sa rédaction.</p>
    }

    @if (file.waiting().length) {
      <h3>Ensuite</h3>
      <ul>
        @for (job of file.waiting(); track job.id) {
          <li>
            <span>{{ job.label }}</span>
            @if (job.target_words) {
              <span class="discret">{{ minutes(job.target_words) }} min</span>
            }
            <button
              type="button"
              class="lien"
              [disabled]="geste.busy()"
              [attr.aria-label]="'Retirer ' + job.label + ' de la file'"
              (click)="arreter(job)"
            >
              Retirer
            </button>
          </li>
        }
      </ul>
    }

    @if (file.running().length || file.waiting().length) {
      <p class="discret">
        {{ total() }}
        Vous pouvez fermer cette page, le travail continue. Si l’application s’arrête, vous pourrez
        le reprendre d’ici.
      </p>
    }
    @if (file.paused() || file.running().length || file.waiting().length) {
      <button type="button" [disabled]="geste.busy()" (click)="basculer()">
        {{ file.paused() ? 'Reprendre la file' : 'Suspendre après ce travail' }}
      </button>
    }
    <app-notice [error]="geste.error()" />
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 14px;
    }
    article,
    ul {
      width: 100%;
    }
    h3 {
      width: 100%;
      padding-top: 14px;
      border-top: 1px solid var(--filet);
    }
    ol {
      margin-top: 8px;
      padding-left: 20px;
      color: var(--encre-3);
      font-size: 14px;
      line-height: 1.8;
    }
    li.actif {
      color: var(--encre);
      font-weight: 600;
    }
    li.fait::after {
      content: ' (fait)';
    }
    ul {
      padding: 0;
      list-style: none;
    }
    ul li {
      display: flex;
      align-items: center;
      gap: 12px;
      border-bottom: 1px solid var(--creux);
    }
    ul li span:first-child {
      flex: 1;
    }
    .alerte {
      padding: 10px 14px;
      border-left: 3px solid var(--ambre);
      background: #faf3e3;
      font-size: 14px;
    }
  `,
})
export class QueuePanel {
  protected readonly file = inject(QueueStore);
  protected readonly projet = inject(ProjectStore);
  protected readonly geste = new Action();
  protected readonly nature = NATURE_TRAVAIL;
  protected readonly heure = heure;
  protected readonly minutes = minutes;

  protected readonly total = computed(() => {
    const mots = this.file.waiting().reduce((somme, j) => somme + (j.target_words ?? 0), 0);
    return mots ? `Environ ${minutes(mots)} min de calcul en attente, hors reprises.` : '';
  });

  protected avancement(job: Job): string {
    return job.progress > 0
      ? `${Math.round(job.progress * 100)} % des sources lues`
      : 'Première source en cours de lecture';
  }
  protected arreter(job: Job): void {
    void this.geste.run(() => this.file.cancel(job));
  }
  protected basculer(): void {
    void this.geste.run(() => this.file.setPaused(!this.file.paused()));
  }
}
