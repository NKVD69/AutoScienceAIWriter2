import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { Action } from '../core/action';
import { PlanNode, PlanNodeEdit } from '../core/models';
import { pluriel } from '../core/words';
import { HumanGate } from '../shared/human-gate';
import { Notice } from '../shared/notice';
import { ProjectStore } from '../stores/project.store';
import { QueueStore } from '../stores/queue.store';

/** Section ouverte à la modification, ou ajoutée sous `parent`. */
type Editing = { id: number } | { parent: number | null };

/** Lire, corriger et valider le plan. */
@Component({
  selector: 'app-plan-editor',
  imports: [NgTemplateOutlet, FormsModule, HumanGate, Notice],
  template: `
    @if (projet.plan(); as plan) {
      <h1>Plan du mémoire</h1>
      <p class="problematique">{{ plan.problematique }}</p>
      @if (plan.research_questions.length) {
        <h2>Questions de recherche</h2>
        <ol>
          @for (q of plan.research_questions; track $index) {
            <li>{{ q }}</li>
          }
        </ol>
      }
      @if (plan.methodology_note) {
        <h2>Note de méthode</h2>
        <p>{{ plan.methodology_note }}</p>
      }

      <div class="porte">
        @if (plan.status === 'VALIDATED') {
          <p>
            <strong>Plan validé.</strong> Modifier sa structure demandera une nouvelle validation
            avant de rédiger à nouveau. Les textes déjà écrits sont conservés.
          </p>
        } @else {
          <app-human-gate
            engagement="Valider signifie que cette structure vous convient. La rédaction s’appuiera dessus."
            label="Valider le plan"
            [blocked]="edition() !== null"
            [action]="valider"
          />
        }
      </div>
      <app-notice [error]="geste.error()" />

      <h2>Sections</h2>
      <p class="discret">{{ longueur() }}</p>
      <ul class="arbre">
        @for (n of projet.nodes(); track n.node.id) {
          <li [style.padding-left.px]="(n.node.level - 1) * 22">
            @if (ouvert(n.node.id)) {
              <ng-container *ngTemplateOutlet="formulaire" />
            } @else {
              <div class="ligne">
                <div class="texte">
                  <span [class.fort]="!n.leaf">{{ n.number }} {{ n.node.title }}</span>
                  <span class="discret">
                    {{ n.node.objective }}
                    @if (n.leaf) {
                      ({{ n.node.target_words }} mots)
                    }
                  </span>
                </div>
                <div class="gestes">
                  <button
                    type="button"
                    class="lien"
                    (click)="modifier(n.node)"
                    [attr.aria-label]="'Modifier ' + n.node.title"
                  >
                    Modifier
                  </button>
                  <button
                    type="button"
                    class="lien"
                    [disabled]="geste.busy()"
                    (click)="deplacer(n.node, -1)"
                    [attr.aria-label]="'Monter ' + n.node.title"
                  >
                    Monter
                  </button>
                  <button
                    type="button"
                    class="lien"
                    [disabled]="geste.busy()"
                    (click)="deplacer(n.node, 1)"
                    [attr.aria-label]="'Descendre ' + n.node.title"
                  >
                    Descendre
                  </button>
                  @if (n.node.level < 5) {
                    <button
                      type="button"
                      class="lien"
                      (click)="ajouter(n.node.id)"
                      [attr.aria-label]="'Ajouter une section sous ' + n.node.title"
                    >
                      Ajouter dessous
                    </button>
                  }
                  <button
                    type="button"
                    class="lien"
                    (click)="aSupprimer.set(n.node.id)"
                    [attr.aria-label]="'Supprimer ' + n.node.title"
                  >
                    Supprimer
                  </button>
                </div>
              </div>
              @if (aSupprimer() === n.node.id) {
                <div
                  class="actions confirmation"
                  role="group"
                  aria-label="Confirmer la suppression"
                >
                  <span>{{ avertissement(n.node) }}</span>
                  <button type="button" [disabled]="geste.busy()" (click)="supprimer(n.node)">
                    Supprimer
                  </button>
                  <button type="button" class="lien" (click)="aSupprimer.set(null)">Garder</button>
                </div>
              }
            }
            @if (ouvertSous(n.node.id)) {
              <ng-container *ngTemplateOutlet="formulaire" />
            }
          </li>
        }
      </ul>
      @if (ouvertSous(null)) {
        <ng-container *ngTemplateOutlet="formulaire" />
      } @else {
        <button type="button" (click)="ajouter(null)">Ajouter un chapitre</button>
      }

      <section class="refaire">
        <h2>Demander un autre plan</h2>
        <p>
          La machine repart du sujet et des sources approuvées.
          @if (rediges()) {
            Les {{ pluriel(rediges(), 'section rédigée', 'sections rédigées') }} resteront attachées
            au plan actuel et ne figureront pas dans le nouveau.
          }
        </p>
        <label for="problematique">Problématique à suivre (facultatif)</label>
        <textarea
          id="problematique"
          rows="3"
          maxlength="1500"
          [ngModel]="problematique()"
          (ngModelChange)="problematique.set($event)"
        ></textarea>
        <button type="button" [disabled]="planEnCours() || geste.busy()" (click)="regenerer()">
          {{ planEnCours() ? 'Plan en préparation' : 'Préparer un autre plan' }}
        </button>
      </section>
    }

    <ng-template #formulaire>
      <form class="cadre pile" (ngSubmit)="enregistrer()">
        <div>
          <label for="section-titre">Titre</label>
          <input
            id="section-titre"
            name="titre"
            [ngModel]="saisie().title"
            (ngModelChange)="changer({ title: $event })"
          />
        </div>
        <div>
          <label for="section-objectif">Ce que la section doit établir</label>
          <textarea
            id="section-objectif"
            name="objectif"
            rows="3"
            [ngModel]="saisie().objective"
            (ngModelChange)="changer({ objective: $event })"
          ></textarea>
        </div>
        <div>
          <label for="section-mots">Longueur visée, en mots (150 à 20 000)</label>
          <input
            id="section-mots"
            name="mots"
            type="number"
            min="150"
            max="20000"
            step="50"
            [ngModel]="saisie().target_words"
            (ngModelChange)="changer({ target_words: $event })"
          />
        </div>
        <div class="actions">
          <button type="submit" class="principal" [disabled]="!complete() || geste.busy()">
            Enregistrer
          </button>
          <button type="button" (click)="edition.set(null)">Annuler</button>
        </div>
      </form>
    </ng-template>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 14px;
      max-width: 860px;
    }
    .problematique {
      font: 400 18px/1.7 var(--prose);
    }
    .porte {
      width: 100%;
      padding: 16px 20px;
      border-radius: 4px;
      background: var(--panneau);
    }
    .arbre {
      width: 100%;
      padding: 0;
      border-bottom: 1px solid var(--filet);
      list-style: none;
    }
    .arbre > li {
      padding: 12px 0;
      border-top: 1px solid var(--filet);
    }
    .ligne {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 20px;
    }
    .texte {
      flex: 1 1 320px;
      min-width: 0;
    }
    .texte > span {
      display: block;
    }
    .gestes {
      display: flex;
      flex-wrap: wrap;
      gap: 0 14px;
      align-self: flex-start;
    }
    .gestes button {
      min-height: 32px;
      font-size: 13px;
    }
    .confirmation {
      margin-top: 8px;
    }
    .refaire {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 10px;
      width: 100%;
      margin-top: 24px;
      padding-top: 24px;
      border-top: 1px solid var(--filet);
    }
    form {
      width: 100%;
      margin-top: 10px;
    }
  `,
})
export class PlanEditor {
  protected readonly projet = inject(ProjectStore);
  private readonly file = inject(QueueStore);
  protected readonly geste = new Action();
  protected readonly pluriel = pluriel;

  protected readonly edition = signal<Editing | null>(null);
  protected readonly saisie = signal<PlanNodeEdit>({
    title: '',
    objective: '',
    target_words: 1000,
  });
  protected readonly aSupprimer = signal<number | null>(null);
  protected readonly problematique = signal('');
  protected readonly planEnCours = computed(() => this.file.find({ kind: 'plan' }) !== null);
  protected readonly rediges = computed(
    () => this.projet.nodes().filter((n) => n.node.section_id !== null).length,
  );
  protected readonly longueur = computed(() => {
    const mots = this.projet.sections().reduce((s, n) => s + n.node.target_words, 0);
    const cible = this.projet.project()?.target_words;
    const total = `${mots.toLocaleString('fr-FR')} mots prévus`;
    return cible ? `${total} pour ${cible.toLocaleString('fr-FR')} visés.` : `${total}.`;
  });
  protected readonly complete = computed(() => {
    const s = this.saisie();
    return (
      s.title.trim().length >= 3 &&
      s.objective.trim().length >= 10 &&
      s.target_words >= 150 &&
      s.target_words <= 20_000
    );
  });

  protected readonly valider = () => this.projet.validatePlan();

  protected ouvert(id: number): boolean {
    const e = this.edition();
    return e !== null && 'id' in e && e.id === id;
  }
  protected ouvertSous(parent: number | null): boolean {
    const e = this.edition();
    return e !== null && 'parent' in e && e.parent === parent;
  }
  protected modifier(n: PlanNode): void {
    this.saisie.set({ title: n.title, objective: n.objective, target_words: n.target_words });
    this.edition.set({ id: n.id });
  }
  protected ajouter(parent: number | null): void {
    this.saisie.set({ title: '', objective: '', target_words: 1000 });
    this.edition.set({ parent });
  }
  protected changer(champs: Partial<PlanNodeEdit>): void {
    this.saisie.update((avant) => ({ ...avant, ...champs }));
  }
  protected enregistrer(): void {
    const e = this.edition();
    if (!e || !this.complete()) return;
    const corps = {
      ...this.saisie(),
      title: this.saisie().title.trim(),
      objective: this.saisie().objective.trim(),
    };
    void this.geste
      .run(() =>
        'id' in e ? this.projet.updateNode(e.id, corps) : this.projet.addNode(e.parent, corps),
      )
      .then((ok) => ok && this.edition.set(null));
  }
  protected deplacer(n: PlanNode, sens: -1 | 1): void {
    void this.geste.run(() => this.projet.moveNode(n.id, sens));
  }

  /** Textes portés par la branche, sous-sections comprises. */
  private textes(n: PlanNode): number {
    return (n.section_id === null ? 0 : 1) + n.children.reduce((s, c) => s + this.textes(c), 0);
  }
  protected avertissement(n: PlanNode): string {
    const textes = this.textes(n);
    return textes
      ? `Cette partie contient ${pluriel(textes, 'texte rédigé', 'textes rédigés')}. Gardés dans le fichier du projet, ils quitteront le mémoire.`
      : n.children.length
        ? 'Supprimer cette partie et ses sous-sections ?'
        : 'Supprimer cette section ?';
  }
  protected supprimer(n: PlanNode): void {
    void this.geste
      .run(() => this.projet.deleteNode(n.id, this.textes(n) > 0))
      .then((ok) => ok && this.aSupprimer.set(null));
  }
  protected regenerer(): void {
    void this.geste.run(() =>
      this.file.submit({ kind: 'plan', problematique: this.problematique().trim() || null }),
    );
  }
}
