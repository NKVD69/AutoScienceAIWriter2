import { Component, computed, inject, signal } from '@angular/core';

import { Action } from '../core/action';
import { exportFileUrl } from '../core/api';
import { CheckIssue, ExportFormat, ExportSummary, IssueKind } from '../core/models';
import { FORMATS, heure, jour, pluriel } from '../core/words';
import { Notice } from '../shared/notice';
import { DeliveryStore } from '../stores/delivery.store';
import { ProjectStore } from '../stores/project.store';
import { QueueStore } from '../stores/queue.store';
import { SourcesStore } from '../stores/sources.store';
import { Workspace } from '../stores/workspace.service';

interface Point {
  title: string;
  detail: string;
  action: { label: string; act: () => void } | null;
}

/** Au-delà, une ligne par section noierait le reste. */
const DETAIL_MAX = 3;

@Component({
  selector: 'app-delivery',
  imports: [Notice],
  template: `
    <main class="page">
      <div>
        <h1>{{ titre() }}</h1>
        <p class="chapeau">{{ chapeau() }}</p>
      </div>
      <app-notice [error]="livraison.error() ?? geste.error()" />

      <div class="colonnes">
        <section class="points">
          @if (bloquants().length) {
            <h2>À régler avant tout document</h2>
            <ul class="liste">
              @for (p of bloquants(); track $index) {
                <li>
                  <div class="corps">
                    <div class="fort">{{ p.title }}</div>
                    <div class="discret">{{ p.detail }}</div>
                  </div>
                  @if (p.action; as a) {
                    <button type="button" (click)="a.act()">{{ a.label }}</button>
                  }
                </li>
              }
            </ul>
          }
          @if (finaux().length) {
            <h2>À régler avant la version finale</h2>
            <ul class="liste">
              @for (p of finaux(); track $index) {
                <li>
                  <div class="corps">
                    <div class="fort">{{ p.title }}</div>
                    <div class="discret">{{ p.detail }}</div>
                  </div>
                  @if (p.action; as a) {
                    <button type="button" (click)="a.act()">{{ a.label }}</button>
                  }
                </li>
              }
            </ul>
          }
          @if (aSavoir().length) {
            <h2>À savoir</h2>
            <ul class="liste">
              @for (p of aSavoir(); track $index) {
                <li>
                  <div class="corps">
                    <div class="fort">{{ p.title }}</div>
                    <div class="discret">{{ p.detail }}</div>
                  </div>
                  @if (p.action; as a) {
                    <button type="button" (click)="a.act()">{{ a.label }}</button>
                  }
                </li>
              }
            </ul>
          }
          @if (enOrdre()) {
            <h2>En ordre</h2>
            <p>{{ enOrdre() }}</p>
          }
        </section>

        <section class="produire cadre">
          <h2>Produire un document</h2>
          <fieldset>
            <legend class="hors-ecran">Formats</legend>
            @for (f of formats; track f.valeur) {
              <label class="case">
                <input
                  type="checkbox"
                  [checked]="choisis().includes(f.valeur)"
                  (change)="basculer(f.valeur)"
                />
                {{ f.nom }}
              </label>
            }
          </fieldset>
          <div class="actions">
            <button
              type="button"
              class="principal"
              [disabled]="!livraison.check()?.preview_ready || impossible()"
              (click)="produire(false)"
            >
              Produire un aperçu
            </button>
            <button
              type="button"
              [disabled]="!livraison.check()?.final_ready || impossible()"
              (click)="produire(true)"
            >
              Version finale
            </button>
          </div>
          <p class="discret">
            @if (travail()) {
              Document en cours de production.
            } @else {
              La version finale demande que tout soit rédigé, validé et sourcé.
            }
          </p>
          <p class="discret">
            La déclaration d’usage de l’IA n’est pas encore rédigée par l’application : ajoutez la
            vôtre avant de remettre le document.
          </p>

          @if (livraison.exports().length) {
            <h2 class="passees">Documents produits</h2>
            <ul class="liste">
              @for (e of livraison.exports(); track e.name) {
                <li>
                  <div class="corps">
                    <div class="fort">{{ nom(e) }}</div>
                    <div class="discret">{{ bilan(e) }}</div>
                    <div class="fichiers">
                      @for (f of e.files; track f) {
                        <a [href]="lien(e, f)" target="_blank" rel="noopener">{{ ouvrir(f) }}</a>
                      }
                    </div>
                  </div>
                </li>
              }
            </ul>
          }
        </section>
      </div>
    </main>
  `,
  styles: `
    .chapeau {
      max-width: 680px;
      margin-top: 8px;
      color: var(--encre-3);
    }
    .points {
      flex: 3 1 480px;
      min-width: 0;
    }
    .points .liste {
      margin: 10px 0 28px;
    }
    .points > p {
      margin-top: 10px;
      color: var(--encre-2);
    }
    .produire {
      display: flex;
      flex: 2 1 340px;
      flex-direction: column;
      gap: 12px;
      min-width: 0;
    }
    fieldset {
      margin: 0;
      padding: 0;
      border: 0;
    }
    .passees {
      margin-top: 14px;
    }
    .fichiers {
      display: flex;
      flex-wrap: wrap;
      gap: 0 20px;
    }
    .fichiers a {
      display: inline-flex;
      align-items: center;
      min-height: 44px;
    }
  `,
})
export class Delivery {
  protected readonly livraison = inject(DeliveryStore);
  private readonly projet = inject(ProjectStore);
  private readonly sources = inject(SourcesStore);
  private readonly file = inject(QueueStore);
  private readonly espace = inject(Workspace);
  protected readonly geste = new Action();
  protected readonly formats = FORMATS;
  protected readonly choisis = signal<ExportFormat[]>(['pdf', 'docx']);

  protected readonly travail = computed(() => this.file.find({ kind: 'export' }));
  protected readonly impossible = computed(
    () => !this.choisis().length || this.travail() !== null || this.geste.busy(),
  );

  protected readonly bloquants = computed(() => this.points('preview'));
  protected readonly finaux = computed(() => this.points('final'));
  protected readonly aSavoir = computed(() => this.points('none'));

  protected readonly titre = computed(() => {
    const c = this.livraison.check();
    if (!c) return 'Livraison';
    if (c.final_ready) return 'Le mémoire est prêt';
    return c.preview_ready
      ? 'L’aperçu est prêt, la version finale attend'
      : 'Un point empêche de produire le document';
  });
  protected readonly chapeau = computed(() => {
    const c = this.livraison.check();
    if (!c) return 'Contrôle du mémoire en cours.';
    return c.preview_ready
      ? 'Vous pouvez produire un aperçu dès maintenant. Les manques y seront signalés dans le texte.'
      : 'Réglez ce qui suit pour produire un aperçu.';
  });
  protected readonly enOrdre = computed(() => {
    const c = this.livraison.check();
    if (!c) return '';
    return [
      c.quarto_version ? `Quarto ${c.quarto_version} installé` : '',
      c.sections_validated
        ? pluriel(c.sections_validated, 'section validée', 'sections validées') +
          ` sur ${c.sections_total}`
        : '',
      c.sources_cited ? pluriel(c.sources_cited, 'source citée', 'sources citées') : '',
    ]
      .filter(Boolean)
      .join(', ');
  });

  constructor() {
    // Le texte a pu changer depuis l'ouverture du projet.
    if (this.projet.id()) void this.livraison.reload();
  }

  private points(blocks: CheckIssue['blocks']): Point[] {
    const issues = (this.livraison.check()?.issues ?? []).filter((i) => i.blocks === blocks);
    const genres = [...new Set(issues.map((i) => i.kind))];
    return genres.flatMap((genre) =>
      this.decrire(
        genre,
        issues.filter((i) => i.kind === genre),
      ),
    );
  }

  private decrire(genre: IssueKind, issues: CheckIssue[]): Point[] {
    const n = issues.length;
    const carte = { label: 'Voir la carte', act: () => this.espace.go('aujourdhui') };
    const lire = (i: CheckIssue, label: string) => ({
      label,
      act: () => this.espace.go('manuscrit', i.node_id),
    });
    const titres = () =>
      issues
        .slice(0, DETAIL_MAX)
        .map((i) => i.title)
        .join(' ; ') + (n > DETAIL_MAX ? ` ; et ${n - DETAIL_MAX} de plus.` : '.');

    switch (genre) {
      case 'no_plan':
        return [
          {
            title: 'Pas encore de plan',
            detail: 'Le document suit le plan du mémoire.',
            action: { ...carte, label: 'Voir les étapes' },
          },
        ];
      case 'plan_not_validated':
        return [
          {
            title: 'Plan non validé',
            detail: 'Sa structure a changé ou n’a pas été relue.',
            action: { label: 'Lire le plan', act: () => this.espace.go('manuscrit') },
          },
        ];
      case 'quarto_missing':
        return [
          {
            title: 'Quarto n’est pas installé',
            detail:
              'Ce logiciel gratuit compose le document. Installez-le depuis quarto.org, puis rouvrez cette page.',
            action: null,
          },
        ];
      case 'unverified_citation':
        return issues.map((i) => ({
          title: `Citation à régler dans « ${i.title} »`,
          detail: `${this.source(i)}. Confirmez son retrait ou reprenez une version qui la contient.`,
          action: lire(i, 'Régler'),
        }));
      case 'unknown_key':
        return issues.map((i) => ({
          title: `Référence inconnue dans « ${i.title} »`,
          detail: `« ${i.detail} » ne correspond à aucune source du projet. Corrigez-la dans le texte.`,
          action: lire(i, 'Corriger'),
        }));
      case 'missing_section':
        return [
          {
            title: pluriel(n, 'section sans texte', 'sections sans texte'),
            detail: `L’aperçu affichera « section non rédigée ». ${titres()}`,
            action: carte,
          },
        ];
      case 'unvalidated_section':
        return [
          {
            title: pluriel(n, 'section non validée', 'sections non validées'),
            detail: titres(),
            action: n === 1 ? lire(issues[0], 'Lire') : carte,
          },
        ];
      case 'preprint_cited':
        return [
          {
            title: pluriel(n, 'prépublication citée', 'prépublications citées'),
            detail: 'Signalée comme telle dans la bibliographie.',
            action: null,
          },
        ];
      case 'source_without_year':
        return [
          {
            title: pluriel(n, 'source citée sans année', 'sources citées sans année'),
            detail: titres(),
            action: { label: 'Compléter', act: () => this.espace.go('sources') },
          },
        ];
    }
  }

  private source(i: CheckIssue): string {
    const s = this.sources.byId(i.source_id ?? -1);
    return s ? `${s.title}${s.year ? `, ${s.year}` : ''}` : (i.detail ?? 'Source');
  }

  protected basculer(format: ExportFormat): void {
    this.choisis.update((avant) =>
      avant.includes(format) ? avant.filter((f) => f !== format) : [...avant, format],
    );
  }
  protected produire(final: boolean): void {
    void this.geste.run(() =>
      this.file.submit({ kind: 'export', export: { formats: this.choisis(), final } }),
    );
  }

  protected nom(e: ExportSummary): string {
    return `${e.final ? 'Version finale' : 'Aperçu'} du ${jour(e.started_at)}, ${heure(e.started_at)}`;
  }
  protected bilan(e: ExportSummary): string {
    if (e.status === 'ECHEC')
      return `La production a échoué. ${e.error ?? 'Quarto n’a rendu aucun fichier. Pour un PDF, vérifiez que LaTeX est installé.'}`;
    return e.sections_missing
      ? `Produit avec ${pluriel(e.sections_missing, 'section', 'sections')} sans texte.`
      : 'Toutes les sections y figurent.';
  }
  protected lien(e: ExportSummary, fichier: string): string {
    return exportFileUrl(this.projet.id(), e.name, fichier);
  }
  protected ouvrir(fichier: string): string {
    const type = fichier.split('.').pop();
    return type === 'pdf'
      ? 'Ouvrir le PDF'
      : type === 'docx'
        ? 'Télécharger le Word'
        : 'Télécharger la page web';
  }
}
