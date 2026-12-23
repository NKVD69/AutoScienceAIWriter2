import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer } from '@angular/platform-browser';

import { Action } from '../core/action';
import { sourceFileUrl } from '../core/api';
import { SourceDocument, SourceKind, SourceUpdate } from '../core/models';
import { TYPES_SOURCE, pluriel } from '../core/words';
import { HumanGate } from '../shared/human-gate';
import { Notice } from '../shared/notice';
import { ProjectStore } from '../stores/project.store';
import { QueueStore } from '../stores/queue.store';
import { SourcesStore } from '../stores/sources.store';

const FORMATS_ACCEPTES = '.pdf,.txt,.md';
/** Préfixes DOI de bioRxiv/medRxiv, arXiv, Research Square, OSF, SSRN. */
const DOI_PREPUBLICATION = /^10\.(1101|64898|48550|21203|31219|31234|2139)\//;

interface Card {
  kind: SourceKind;
  title: string;
  authors: string;
  year: number | null;
  doi: string;
  venue: string;
}

const fiche = (s: SourceDocument): Card => ({
  kind: s.kind,
  title: s.title,
  authors: s.authors ?? '',
  year: s.year,
  doi: s.doi ?? '',
  venue: s.venue ?? '',
});

@Component({
  selector: 'app-sources',
  imports: [FormsModule, HumanGate, Notice],
  template: `
    <main class="page">
      <div class="entete">
        <div>
          <h1>{{ sources.toCheck().length ? 'Vérifier avant d’approuver' : 'Vos sources' }}</h1>
          <p class="discret">
            Ces fiches deviendront votre bibliographie. Corrigez ici ce que la lecture automatique a
            manqué.
          </p>
        </div>
        <input
          #fichiers
          type="file"
          multiple
          class="hors-ecran"
          tabindex="-1"
          aria-label="Fichiers à ajouter"
          [accept]="formats"
          (change)="importer(fichiers)"
        />
        <button type="button" [disabled]="!!sources.importing()" (click)="fichiers.click()">
          {{ sources.importing() ? 'Ajout de ' + sources.importing() : 'Ajouter des PDF' }}
        </button>
      </div>

      <app-notice [error]="sources.error() ?? geste.error()" />
      @if (sources.imports().length) {
        <ul class="imports" aria-live="polite">
          @for (r of sources.imports(); track $index) {
            <li>{{ r.name }} : {{ r.message }}</li>
          }
        </ul>
      }
      @if (sources.toIndex().length) {
        <div class="indexer">
          <p>
            {{ pluriel(sources.toIndex().length, 'source approuvée', 'sources approuvées') }} à
            indexer avant de pouvoir servir à la rédaction.
          </p>
          <button type="button" [disabled]="indexation() || geste.busy()" (click)="indexer()">
            {{ indexation() ? 'Indexation en cours' : 'Indexer' }}
          </button>
        </div>
      }

      <div class="colonnes">
        <section class="listes">
          @if (sources.toCheck().length) {
            <h2>À vérifier ({{ sources.toCheck().length }})</h2>
            <div class="choix">
              @for (s of sources.toCheck(); track s.id) {
                <button
                  type="button"
                  [attr.aria-pressed]="s.id === courante()?.id"
                  (click)="choisir(s)"
                >
                  <span class="fort">{{ s.title }}</span>
                  <span class="discret">{{ manque(s) }}</span>
                </button>
              }
            </div>
          }
          @if (sources.approved().length) {
            <h2>Approuvées ({{ sources.approved().length }})</h2>
            <div class="choix">
              @for (s of sources.approved(); track s.id) {
                <button
                  type="button"
                  [attr.aria-pressed]="s.id === courante()?.id"
                  (click)="choisir(s)"
                >
                  <span class="fort">{{ s.title }}</span>
                  <span class="discret">
                    {{ s.authors ?? 'Auteur inconnu' }}, {{ s.year ?? 'sans année' }}.
                    {{ s.chunk_count ? 'Indexée' : 'Pas encore indexée' }}
                  </span>
                </button>
              }
            </div>
          }
          @if (sources.loaded() && !sources.all().length) {
            <p>
              Aucune source pour l’instant. Ajoutez les PDF sur lesquels votre mémoire s’appuie : il
              en faut au moins trois pour rédiger.
            </p>
          }
        </section>

        @if (courante(); as s) {
          <section class="document">
            <h2>Document</h2>
            @if (estPdf()) {
              <iframe [src]="apercu()" title="Première page du document"></iframe>
              <a [href]="lien()" target="_blank" rel="noopener">Ouvrir dans un onglet</a>
            } @else {
              <p><a [href]="lien()">Télécharger le fichier importé</a></p>
            }
          </section>

          @if (carte(); as c) {
            <section class="fiche pile">
              <h2>Fiche bibliographique</h2>
              <div>
                <label for="titre">Titre</label>
                <textarea
                  id="titre"
                  rows="2"
                  [ngModel]="c.title"
                  (ngModelChange)="changer({ title: $event })"
                ></textarea>
              </div>
              <div>
                <label for="auteurs">Auteurs</label>
                <input
                  id="auteurs"
                  [ngModel]="c.authors"
                  (ngModelChange)="changer({ authors: $event })"
                />
              </div>
              <div>
                <label for="annee">Année</label>
                <input
                  id="annee"
                  type="number"
                  min="1000"
                  max="2200"
                  [class.manquant]="!c.year"
                  [attr.aria-describedby]="c.year ? null : 'aide-annee'"
                  [ngModel]="c.year"
                  (ngModelChange)="changer({ year: $event })"
                />
                @if (!c.year) {
                  <p id="aide-annee" class="manque">
                    Absente du fichier. Elle figure souvent sur la première page.
                  </p>
                }
              </div>
              <div>
                <label for="doi">DOI</label>
                <input id="doi" [ngModel]="c.doi" (ngModelChange)="changer({ doi: $event })" />
              </div>
              <div>
                <label for="revue">Revue ou éditeur</label>
                <input
                  id="revue"
                  [ngModel]="c.venue"
                  (ngModelChange)="changer({ venue: $event })"
                />
              </div>
              <div>
                <label for="type">Type</label>
                <select id="type" [ngModel]="c.kind" (ngModelChange)="changer({ kind: $event })">
                  @for (t of types; track t.valeur) {
                    <option [value]="t.valeur">{{ t.nom }}</option>
                  }
                </select>
                @if (prepublicationProbable()) {
                  <p class="manque">Ce DOI est celui d’un serveur de prépublications.</p>
                }
                @if (c.kind === 'preprint') {
                  <p class="discret">
                    La mention « prépublication » suivra la source jusque dans la bibliographie.
                  </p>
                }
              </div>

              @if (s.approved_at) {
                <button
                  type="button"
                  [disabled]="!modifiee() || !c.title.trim() || geste.busy()"
                  (click)="corriger(s)"
                >
                  {{ modifiee() ? 'Enregistrer la fiche' : 'Fiche enregistrée' }}
                </button>
              } @else {
                <app-human-gate
                  engagement="Approuver signifie que vous avez vérifié cette source et que le mémoire peut s’appuyer dessus."
                  [label]="
                    sources.toCheck().length > 1 ? 'Approuver et passer à la suivante' : 'Approuver'
                  "
                  [blocked]="!c.title.trim()"
                  [action]="approuver"
                />
              }
              @if (confirmation()) {
                <div class="actions" role="group" aria-label="Confirmer le retrait">
                  <span>Retirer cette source du projet ?</span>
                  <button type="button" [disabled]="geste.busy()" (click)="ecarter(s)">
                    Retirer
                  </button>
                  <button type="button" class="lien" (click)="confirmation.set(false)">
                    Garder
                  </button>
                </div>
              } @else {
                <button type="button" class="lien" (click)="confirmation.set(true)">
                  Écarter cette source
                </button>
              }
            </section>
          }
        }
      </div>
    </main>
  `,
  styles: `
    .entete {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 14px 24px;
    }
    .entete p {
      max-width: 640px;
      margin-top: 8px;
      font-size: 15px;
    }
    .imports {
      padding: 0;
      font-size: 14px;
      list-style: none;
    }
    .indexer {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px 20px;
      padding: 14px 18px;
      border-radius: 4px;
      background: var(--panneau);
    }
    .indexer p {
      flex: 1 1 320px;
    }
    .listes {
      display: flex;
      flex: 1 1 280px;
      flex-direction: column;
      gap: 12px;
      min-width: 0;
    }
    .choix {
      margin-bottom: 16px;
      border-top: 1px solid var(--filet);
    }
    .choix button {
      flex-direction: column;
      align-items: flex-start;
      width: 100%;
      padding: 12px;
      border: 0;
      border-bottom: 1px solid var(--filet);
      border-radius: 0;
      font: 400 15px/1.4 var(--ui);
      text-align: left;
      overflow-wrap: anywhere;
    }
    .choix button[aria-pressed='true'] {
      background: var(--creux);
      box-shadow: inset 3px 0 var(--encre);
    }
    .choix .fort {
      font-weight: 500;
    }
    .document {
      display: flex;
      flex: 2 1 380px;
      flex-direction: column;
      gap: 12px;
      min-width: 0;
    }
    iframe {
      width: 100%;
      height: 620px;
      border: 1px solid var(--filet);
      border-radius: 4px;
      background: var(--blanc);
    }
    .fiche {
      flex: 1 1 320px;
      min-width: 0;
    }
    .fiche > button {
      align-self: flex-start;
    }
    .manquant {
      border: 2px solid var(--rouge) !important;
    }
    .manque {
      margin-top: 6px;
      color: var(--rouge-texte);
      font-size: 14px;
    }
  `,
})
export class Sources {
  protected readonly sources = inject(SourcesStore);
  private readonly projet = inject(ProjectStore);
  private readonly file = inject(QueueStore);
  private readonly sanitizer = inject(DomSanitizer);
  protected readonly geste = new Action();
  protected readonly types = TYPES_SOURCE;
  protected readonly formats = FORMATS_ACCEPTES;
  protected readonly pluriel = pluriel;

  private readonly choix = signal<number | null>(null);
  private readonly saisie = signal<Partial<Card>>({});
  protected readonly confirmation = signal(false);

  /** Source choisie, sinon la première à vérifier, sinon la première approuvée. */
  protected readonly courante = computed(
    () =>
      this.sources.byId(this.choix() ?? -1) ??
      this.sources.toCheck()[0] ??
      this.sources.approved()[0] ??
      null,
  );
  private readonly courantId = computed(() => this.courante()?.id ?? null);
  protected readonly carte = computed<Card | null>(() => {
    const s = this.courante();
    return s ? { ...fiche(s), ...this.saisie() } : null;
  });
  protected readonly modifiee = computed(() => {
    const s = this.courante();
    return s !== null && JSON.stringify(fiche(s)) !== JSON.stringify(this.carte());
  });
  protected readonly prepublicationProbable = computed(() => {
    const c = this.carte();
    return !!c && c.kind !== 'preprint' && DOI_PREPUBLICATION.test(c.doi.trim());
  });

  protected readonly lien = computed(() => sourceFileUrl(this.projet.id(), this.courantId() ?? 0));
  /** Adresse construite de deux nombres : rien de saisi n'y entre. */
  protected readonly apercu = computed(() =>
    this.sanitizer.bypassSecurityTrustResourceUrl(`${this.lien()}#page=1&view=FitH`),
  );
  protected readonly estPdf = computed(
    () => this.courante()?.file_path?.toLowerCase().endsWith('.pdf') ?? false,
  );
  protected readonly indexation = computed(() => this.file.find({ kind: 'ingest' }) !== null);

  constructor() {
    // La saisie appartient à une source : elle ne suit pas la suivante.
    effect(() => {
      this.courantId();
      untracked(() => {
        this.saisie.set({});
        this.confirmation.set(false);
      });
    });
  }

  protected manque(s: SourceDocument): string {
    const manques = [
      s.year === null ? 'année' : '',
      s.authors ? '' : 'auteurs',
      s.doi ? '' : 'DOI',
    ].filter(Boolean);
    return manques.length ? `À compléter : ${manques.join(', ')}` : 'Fiche complète';
  }

  protected choisir(s: SourceDocument): void {
    this.choix.set(s.id);
  }
  protected changer(champs: Partial<Card>): void {
    this.saisie.update((avant) => ({ ...avant, ...champs }));
  }
  protected importer(champ: HTMLInputElement): void {
    const fichiers = [...(champ.files ?? [])];
    champ.value = '';
    if (fichiers.length) void this.sources.importFiles(fichiers);
  }

  private corps(): SourceUpdate {
    const c = this.carte() as Card;
    const ouNul = (texte: string) => texte.trim() || null;
    return {
      kind: c.kind,
      title: c.title.trim(),
      year: c.year || null,
      authors: ouNul(c.authors),
      doi: ouNul(c.doi),
      venue: ouNul(c.venue),
    };
  }

  protected corriger(s: SourceDocument): void {
    void this.geste.run(async () => {
      await this.sources.update(s.id, this.corps());
      this.saisie.set({});
    });
  }

  protected readonly approuver = async () => {
    const s = this.courante();
    if (!s) return;
    if (this.modifiee()) await this.sources.update(s.id, this.corps());
    const suivante = this.sources.toCheck().find((autre) => autre.id !== s.id);
    await this.sources.approve(s.id);
    this.choix.set(suivante?.id ?? null);
    // Dernière fiche vérifiée : l'indexation suit, c'est la seule suite possible.
    if (!suivante && !this.indexation()) this.indexer();
  };

  protected ecarter(s: SourceDocument): void {
    void this.geste.run(async () => {
      await this.sources.discard(s.id);
      this.choix.set(null);
    });
  }
  protected indexer(): void {
    void this.geste.run(() => this.file.submit({ kind: 'ingest' }));
  }
}
