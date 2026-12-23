import { Injectable, computed, inject, signal } from '@angular/core';

import { Api } from '../core/api';
import { Loadable } from '../core/loadable';
import { Job, JobQueue, JobRequest } from '../core/models';

const RYTHME_ACTIF = 2000;
const RYTHME_CALME = 10_000;

const active = (job: Job) => job.status === 'running' || job.status === 'queued';
const inachevee = (job: Job) => job.status === 'failed' || job.status === 'interrupted';

/**
 * File de travail, lue à intervalle régulier.
 *
 * Le travail vit dans le service : cet état peut être perdu à tout moment sans
 * que rien ne s'arrête. Les autres stores s'abonnent à `onFinished` pour relire
 * ce qu'un travail vient de produire.
 */
@Injectable({ providedIn: 'root' })
export class QueueStore {
  private readonly api = inject(Api);
  private readonly _queue = new Loadable<JobQueue>();
  private readonly _announcement = signal('');
  private projet = 0;
  private minuterie: ReturnType<typeof setTimeout> | undefined;
  private suivis = new Set<number>();
  private readonly auditeurs = new Set<(job: Job) => void>();

  readonly error = this._queue.error;
  readonly announcement = this._announcement.asReadonly();
  readonly paused = computed(() => this._queue.data()?.paused ?? false);
  readonly busyElsewhere = computed(() => this._queue.data()?.busy_elsewhere ?? false);
  private readonly jobs = computed(() => this._queue.data()?.jobs ?? []);
  readonly running = computed(() => this.jobs().filter((j) => j.status === 'running'));
  readonly waiting = computed(() => this.jobs().filter((j) => j.status === 'queued'));

  /** Échecs à reprendre : le dernier essai de chaque travail, s'il a échoué. */
  readonly unfinished = computed(() => {
    const vus = new Set<string>();
    return this.jobs().filter((job) => {
      const cible = `${job.request.kind}:${job.node_id ?? ''}`;
      if (vus.has(cible)) return false;
      vus.add(cible);
      return inachevee(job);
    });
  });

  open(projet: number): void {
    this.close();
    this.projet = projet;
    this._queue.set(null);
    this.suivis.clear();
    void this.tick();
  }

  close(): void {
    clearTimeout(this.minuterie);
    this.projet = 0;
  }

  onFinished(auditeur: (job: Job) => void): () => void {
    this.auditeurs.add(auditeur);
    return () => this.auditeurs.delete(auditeur);
  }

  /** Travail actif sur un nœud, ou d'un genre donné. */
  find(cible: { node?: number; kind?: Job['request']['kind'] }): Job | null {
    return (
      this.jobs().find(
        (j) =>
          active(j) &&
          (cible.node === undefined || j.node_id === cible.node) &&
          (cible.kind === undefined || j.request.kind === cible.kind),
      ) ?? null
    );
  }

  async submit(requete: JobRequest): Promise<void> {
    // Suivi dès la demande : un travail bref peut finir avant la lecture suivante.
    this.suivis.add((await this.api.submitJob(this.projet, requete)).id);
    await this.tick();
  }
  async cancel(job: Job): Promise<void> {
    await this.api.cancelJob(this.projet, job.id);
    await this.tick();
  }
  async retry(job: Job): Promise<void> {
    this.suivis.add((await this.api.retryJob(this.projet, job.id)).id);
    await this.tick();
  }
  async setPaused(paused: boolean): Promise<void> {
    this._queue.set(await this.api.pauseJobs(this.projet, paused));
  }

  private async tick(): Promise<void> {
    clearTimeout(this.minuterie);
    const projet = this.projet;
    if (!projet) return;
    await this._queue.load(() => this.api.jobs(projet));
    if (projet !== this.projet) return;
    this.signalerFins();
    clearTimeout(this.minuterie);
    this.minuterie = setTimeout(
      () => void this.tick(),
      this.jobs().some(active) ? RYTHME_ACTIF : RYTHME_CALME,
    );
  }

  private signalerFins(): void {
    for (const job of this.jobs()) {
      if (active(job)) {
        this.suivis.add(job.id);
      } else if (this.suivis.delete(job.id)) {
        if (job.status !== 'cancelled') {
          this._announcement.set(
            job.status === 'done' ? `Terminé : ${job.label}` : `En échec : ${job.label}`,
          );
        }
        this.auditeurs.forEach((auditeur) => auditeur(job));
      }
    }
  }
}
