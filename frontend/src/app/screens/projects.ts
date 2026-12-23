import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import { Action } from '../core/action';
import { Api } from '../core/api';
import { Loadable } from '../core/loadable';
import { AcademicLevel, Project } from '../core/models';
import { jour } from '../core/words';
import { Notice } from '../shared/notice';

const NIVEAUX: { valeur: AcademicLevel; nom: string; mots: number }[] = [
  { valeur: 'master', nom: 'Master', mots: 30_000 },
  { valeur: 'ingenieur', nom: 'Diplôme d’ingénieur', mots: 20_000 },
  { valeur: 'doctorat', nom: 'Doctorat', mots: 80_000 },
  { valeur: 'hdr', nom: 'HDR', mots: 60_000 },
];

@Component({
  selector: 'app-projects',
  imports: [FormsModule, RouterLink, Notice],
  template: `
    <main class="page">
      <h1>{{ projets()?.length ? 'Vos mémoires' : 'Commencer un mémoire' }}</h1>
      <app-notice [error]="liste.error()" />
      <div class="colonnes">
        @if (projets()?.length) {
          <section class="existants" aria-label="Mémoires en cours">
            <ul class="liste">
              @for (p of projets(); track p.id) {
                <li>
                  <div class="corps">
                    <a class="fort" [routerLink]="['/projets', p.id]">{{ p.name }}</a>
                    <div class="discret">{{ p.subject }}</div>
                    <div class="discret">Créé le {{ jour(p.created_at) }}</div>
                  </div>
                </li>
              }
            </ul>
          </section>
        }
        <form class="nouveau cadre pile" (ngSubmit)="creer()">
          <h2>Nouveau mémoire</h2>
          <div>
            <label for="sujet">Sujet de recherche</label>
            <textarea
              id="sujet"
              name="sujet"
              rows="3"
              [ngModel]="sujet()"
              (ngModelChange)="sujet.set($event)"
              aria-describedby="aide-sujet"
            ></textarea>
            <p id="aide-sujet" class="discret">
              Une phrase suffit. Elle guidera le plan, que vous relirez avant toute rédaction.
            </p>
          </div>
          <div>
            <label for="nom">Titre court</label>
            <input id="nom" name="nom" [ngModel]="nom()" (ngModelChange)="nom.set($event)" />
          </div>
          <div class="duo">
            <div>
              <label for="niveau">Niveau</label>
              <select
                id="niveau"
                name="niveau"
                [ngModel]="niveau()"
                (ngModelChange)="choisirNiveau($event)"
              >
                @for (n of niveaux; track n.valeur) {
                  <option [value]="n.valeur">{{ n.nom }}</option>
                }
              </select>
            </div>
            <div>
              <label for="mots">Longueur visée, en mots</label>
              <input
                id="mots"
                name="mots"
                type="number"
                min="5000"
                step="1000"
                [ngModel]="mots()"
                (ngModelChange)="mots.set($event)"
              />
            </div>
          </div>
          <div>
            <label for="discipline">Discipline (facultatif)</label>
            <input
              id="discipline"
              name="discipline"
              [ngModel]="discipline()"
              (ngModelChange)="discipline.set($event)"
            />
          </div>
          <div class="actions">
            <button type="submit" class="principal" [disabled]="!complet() || creation.busy()">
              Créer et ajouter des sources
            </button>
          </div>
          <app-notice [error]="creation.error()" />
        </form>
      </div>
    </main>
  `,
  styles: `
    .existants {
      flex: 3 1 420px;
      min-width: 0;
    }
    .nouveau {
      flex: 2 1 360px;
      max-width: 640px;
    }
    .duo {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      align-items: end;
      gap: 16px;
    }
    .discret {
      margin-top: 4px;
    }
  `,
})
export class Projects {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  protected readonly liste = new Loadable<Project[]>();
  protected readonly creation = new Action();
  protected readonly niveaux = NIVEAUX;
  protected readonly jour = jour;
  protected readonly projets = this.liste.data;

  protected readonly sujet = signal('');
  protected readonly nom = signal('');
  protected readonly discipline = signal('');
  protected readonly niveau = signal<AcademicLevel>('doctorat');
  protected readonly mots = signal<number | null>(80_000);
  protected readonly complet = computed(
    () =>
      this.sujet().trim().length >= 10 &&
      this.nom().trim().length > 0 &&
      (this.mots() ?? 0) >= 5000,
  );

  constructor() {
    void this.liste.load(() => this.api.projects());
  }

  protected choisirNiveau(niveau: AcademicLevel): void {
    this.niveau.set(niveau);
    this.mots.set(NIVEAUX.find((n) => n.valeur === niveau)?.mots ?? this.mots());
  }

  protected creer(): void {
    if (!this.complet()) return;
    void this.creation.run(async () => {
      const projet = await this.api.createProject({
        name: this.nom().trim(),
        subject: this.sujet().trim(),
        discipline: this.discipline().trim() || null,
        academic_level: this.niveau(),
        target_words: this.mots() ?? 60_000,
      });
      await this.router.navigate(['/projets', projet.id, 'sources']);
    });
  }
}
