import { Component, computed, inject } from '@angular/core';

import { Action } from '../core/action';
import { Job } from '../core/models';
import { NumberedNode } from '../core/plan-tree';
import { enLettres, pluriel } from '../core/words';
import { Notice } from '../shared/notice';
import { DeliveryStore } from '../stores/delivery.store';
import { ProjectStore } from '../stores/project.store';
import { QueueStore } from '../stores/queue.store';
import { SourcesStore } from '../stores/sources.store';
import { Workspace } from '../stores/workspace.service';
import { QueuePanel } from './queue-panel';

/** Un point qui demande l'auteur, et où aller pour le traiter. */
interface Decision {
  id: string;
  title: string;
  detail: string;
  label: string;
  act: () => void;
}

type CardState = 'validee' | 'relue' | 'redigee' | 'encours' | 'file' | 'afaire';

const ETATS: Record<CardState, string> = {
  validee: 'Validée',
  relue: 'Relue, à décider',
  redigee: 'Rédigée, à relire',
  encours: 'En rédaction',
  file: 'Dans la file',
  afaire: 'À rédiger',
};

/** Nombre de sources sous lequel la rédaction manque de matière (US-301). */
const SOURCES_MINIMUM = 3;

@Component({
  selector: 'app-today',
  imports: [Notice, QueuePanel],
  template: `
    <main class="page">
      <h1>{{ titre() }}</h1>
      <app-notice [error]="projet.planError() ?? sources.error() ?? geste.error()" />

      <div class="colonnes">
        <section class="decisions" aria-label="Vos décisions">
          @if (projet.noPlan()) {
            <ol class="etapes">
              <li [class.fait]="sources.indexed().length >= minimum">
                <h3>Réunir vos sources</h3>
                <p>
                  Au moins trois, approuvées et indexées. La rédaction ne s’appuiera que sur elles.
                </p>
                <p class="discret">{{ bilanSources() }}</p>
                <button type="button" (click)="espace.go('sources')">Ouvrir les sources</button>
              </li>
              <li>
                <h3>Demander un plan</h3>
                <p>La machine en propose un à partir du sujet et des sources approuvées.</p>
                <button
                  type="button"
                  [disabled]="!peutPlanifier() || geste.busy()"
                  (click)="planifier()"
                >
                  {{ planEnCours() ? 'Plan en préparation' : 'Préparer un plan' }}
                </button>
              </li>
              <li>
                <h3>Relire et valider le plan</h3>
                <p>Rien n’est rédigé avant votre accord.</p>
              </li>
            </ol>
          }
          @if (decisions().length) {
            <ul class="liste">
              @for (d of decisions(); track d.id) {
                <li>
                  <div class="corps">
                    <div class="fort">{{ d.title }}</div>
                    <div class="discret">{{ d.detail }}</div>
                  </div>
                  <button type="button" [disabled]="geste.busy()" (click)="d.act()">
                    {{ d.label }}
                  </button>
                </li>
              }
            </ul>
          } @else if (projet.plan()) {
            <p class="discret">
              Les sections rédigées, les sources à vérifier et les travaux interrompus apparaîtront
              ici.
            </p>
          }
        </section>
        <app-queue-panel class="cadre file" />
      </div>

      @if (projet.plan()) {
        <section>
          <h2>Carte du mémoire</h2>
          <p class="discret bilan">
            {{ bilan() }}
            @if (projet.planReady()) {
              Choisissez une section à rédiger pour l’ajouter à la file.
            } @else {
              La rédaction s’ouvrira quand vous aurez validé le plan.
            }
          </p>
          @for (c of carte(); track c.number) {
            <div class="chapitre">
              <h3>{{ c.number }}. {{ c.title }}</h3>
              <div class="sections">
                @for (s of c.sections; track s.node.id) {
                  <button
                    type="button"
                    [class]="s.state"
                    [disabled]="s.state === 'afaire' && (!projet.planReady() || geste.busy())"
                    (click)="choisir(s)"
                  >
                    <span>{{ s.number }} {{ s.node.title }}</span>
                    <span class="fort">{{ etats[s.state] }}</span>
                  </button>
                }
              </div>
            </div>
          }
        </section>
      }
    </main>
  `,
  styles: `
    .decisions {
      flex: 3 1 480px;
      min-width: 0;
    }
    .file {
      flex: 2 1 340px;
      min-width: 0;
    }
    .etapes {
      display: flex;
      flex-direction: column;
      gap: 24px;
      margin-bottom: 28px;
      padding-left: 22px;
    }
    .etapes li::marker {
      font-weight: 600;
    }
    .etapes li.fait h3::after {
      content: ' (fait)';
      color: var(--vert);
    }
    .etapes button {
      margin-top: 10px;
    }
    .bilan {
      margin: 6px 0 16px;
    }
    .chapitre {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 16px;
      margin-bottom: 12px;
    }
    .chapitre h3 {
      flex: 0 0 190px;
      padding-top: 10px;
      overflow-wrap: anywhere;
    }
    .sections {
      display: grid;
      flex: 1 1 440px;
      grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
      gap: 8px;
    }
    .sections button {
      flex-direction: column;
      align-items: flex-start;
      justify-content: space-between;
      gap: 4px;
      min-height: 72px;
      padding: 10px 12px;
      font: 400 14px/1.35 var(--ui);
      text-align: left;
      overflow-wrap: anywhere;
    }
    .sections .fort {
      font-size: 13px;
    }
    .sections .validee {
      border-color: var(--vert);
      background: var(--vert-fond);
    }
    .sections .relue,
    .sections .redigee {
      border: 2px solid var(--ambre);
      background: var(--blanc);
    }
    .sections .encours {
      border: 2px solid var(--bleu);
      background: var(--bleu-fond);
    }
    .sections .file {
      border: 2px solid var(--encre);
      background: var(--blanc);
    }
    .sections .afaire {
      border: 1px dashed #7a7f87;
    }
  `,
})
export class Today {
  protected readonly projet = inject(ProjectStore);
  protected readonly sources = inject(SourcesStore);
  protected readonly espace = inject(Workspace);
  private readonly file = inject(QueueStore);
  private readonly livraison = inject(DeliveryStore);
  protected readonly geste = new Action();
  protected readonly etats = ETATS;
  protected readonly minimum = SOURCES_MINIMUM;

  protected readonly planEnCours = computed(() => this.file.find({ kind: 'plan' }) !== null);
  protected readonly peutPlanifier = computed(
    () => !this.planEnCours() && this.sources.approved().length >= SOURCES_MINIMUM,
  );

  protected readonly carte = computed(() =>
    this.projet.chapters().map((c) => ({
      ...c,
      sections: c.sections.map((s) => ({ ...s, state: this.etat(s) })),
    })),
  );

  protected readonly decisions = computed<Decision[]>(() => {
    const liste: Decision[] = [];
    const plan = this.projet.plan();
    if (plan && plan.status !== 'VALIDATED') {
      liste.push({
        id: 'plan',
        title: 'Le plan attend votre accord',
        detail:
          'Relisez la structure, corrigez-la si besoin, puis validez pour ouvrir la rédaction.',
        label: 'Lire le plan',
        act: () => this.espace.go('manuscrit'),
      });
    }

    const enSuspens = new Map<number, number>();
    for (const point of this.livraison.check()?.issues ?? []) {
      if ((point.kind === 'unverified_citation' || point.kind === 'unknown_key') && point.node_id) {
        enSuspens.set(point.node_id, (enSuspens.get(point.node_id) ?? 0) + 1);
      }
    }
    for (const { node, number } of this.projet.sections()) {
      const statut = node.section_status;
      if (!statut || statut === 'VALIDATED' || this.file.find({ node: node.id })) continue;
      const citations = enSuspens.get(node.id) ?? 0;
      const note =
        node.quality_score === null
          ? 'Pas encore relue par la machine.'
          : `Relue, note ${Math.round(node.quality_score)} sur 100.`;
      liste.push({
        id: `section-${node.id}`,
        title: `${number} ${node.title}`,
        detail: citations
          ? `${note} ${pluriel(citations, 'citation')} à régler.`
          : `${note} Il reste à la lire et à la valider.`,
        label: 'Lire et décider',
        act: () => this.espace.go('manuscrit', node.id),
      });
    }

    const aVerifier = this.sources.toCheck();
    if (aVerifier.length) {
      const sansAnnee = aVerifier.filter((s) => s.year === null).length;
      liste.push({
        id: 'sources',
        title: `${pluriel(aVerifier.length, 'source')} à vérifier`,
        detail: sansAnnee
          ? `Sans année : ${sansAnnee}. Une source n’est utilisée qu’une fois approuvée.`
          : 'Une source n’est utilisée qu’une fois approuvée.',
        label: 'Vérifier les fiches',
        act: () => this.espace.go('sources'),
      });
    }
    for (const job of this.file.unfinished()) {
      liste.push({
        id: `travail-${job.id}`,
        title: job.status === 'failed' ? `Échec : ${job.label}` : `Interrompu : ${job.label}`,
        detail: job.error ?? 'L’application s’est arrêtée pendant ce travail.',
        label: 'Relancer',
        act: () => this.relancer(job),
      });
    }
    return liste;
  });

  protected readonly titre = computed(() => {
    const n = this.decisions().length;
    if (!this.projet.plan() && !this.projet.noPlan()) return 'Aujourd’hui';
    if (n === 0)
      return this.projet.noPlan() ? 'Mettre le mémoire en route' : 'Rien n’attend de décision';
    return `${enLettres(n)} ${n > 1 ? 'points attendent' : 'point attend'} votre décision`;
  });

  protected readonly bilanSources = computed(() => {
    const total = this.sources.approved().length;
    const indexees = this.sources.indexed().length;
    return `${pluriel(total, 'source approuvée', 'sources approuvées')}, dont ${pluriel(indexees, 'indexée')}.`;
  });

  protected readonly bilan = computed(() => {
    const etats = this.carte().flatMap((c) => c.sections.map((s) => s.state));
    const n = (...voulus: CardState[]) => etats.filter((e) => voulus.includes(e)).length;
    return [
      pluriel(n('validee'), 'section validée', 'sections validées'),
      `${n('relue', 'redigee')} à décider`,
      `${n('encours', 'file')} en cours ou dans la file`,
      `${n('afaire')} à rédiger.`,
    ].join(', ');
  });

  private etat({ node }: NumberedNode): CardState {
    const travail = this.file.find({ node: node.id });
    if (travail) return travail.status === 'running' ? 'encours' : 'file';
    if (node.section_status === 'VALIDATED') return 'validee';
    if (node.section_status) return node.quality_score === null ? 'redigee' : 'relue';
    return 'afaire';
  }

  protected choisir(section: NumberedNode & { state: CardState }): void {
    const { id } = section.node;
    if (section.state === 'afaire') {
      void this.geste.run(() => this.file.submit({ kind: 'draft', node_id: id }));
    } else {
      this.espace.go('manuscrit', id);
    }
  }
  protected planifier(): void {
    void this.geste.run(() => this.file.submit({ kind: 'plan' }));
  }
  private relancer(job: Job): void {
    void this.geste.run(() => this.file.retry(job));
  }
}
