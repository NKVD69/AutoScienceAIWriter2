import { Component, OnDestroy, computed, effect, inject, input, untracked } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { ProjectStore } from '../stores/project.store';
import { QueueStore } from '../stores/queue.store';
import { Workspace } from '../stores/workspace.service';
import { Notice } from '../shared/notice';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Notice],
  template: `
    <header>
      <a routerLink="/" class="titre" aria-label="Tous les mémoires">
        {{ store.project()?.name ?? 'Mémoire' }}
      </a>
      <nav aria-label="Espaces du projet">
        @for (e of espaces; track e.chemin) {
          <a
            [routerLink]="['/projets', store.id(), e.chemin]"
            routerLinkActive="ici"
            ariaCurrentWhenActive="page"
            >{{ e.nom }}</a
          >
        }
      </nav>
      <div class="etat">
        {{ etat() }}
        <a [routerLink]="['/projets', store.id(), 'libre']">Disposition libre</a>
      </div>
    </header>
    <div class="hors-ecran" aria-live="polite">{{ file.announcement() }}</div>
    @if (store.projectError() || file.error()) {
      <div class="bandeau">
        <app-notice [error]="store.projectError() ?? file.error()" />
      </div>
    }
    <router-outlet />
  `,
  styles: `
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 28px;
      padding: 6px 32px;
      border-bottom: 1px solid var(--filet);
    }
    .titre {
      max-width: 340px;
      overflow: hidden;
      color: var(--encre);
      font-weight: 600;
      text-decoration: none;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    nav {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    nav a {
      display: flex;
      align-items: center;
      min-height: 44px;
      padding: 0 14px;
      border-bottom: 3px solid transparent;
      color: var(--encre);
      text-decoration: none;
    }
    nav a.ici {
      border-color: var(--vert);
      font-weight: 600;
    }
    .etat {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 20px;
      margin-left: auto;
      color: var(--encre-3);
      font-size: 14px;
    }
    .bandeau {
      padding: 12px 32px 0;
    }
    @media (max-width: 640px) {
      header {
        padding: 6px 18px;
      }
      nav a {
        padding: 0 9px;
      }
    }
  `,
})
export class Shell implements OnDestroy {
  protected readonly store = inject(ProjectStore);
  protected readonly file = inject(QueueStore);
  private readonly workspace = inject(Workspace);

  /** Lié au segment `:projet` de l'adresse. */
  readonly projet = input.required<string>();

  protected readonly espaces = [
    { chemin: 'aujourdhui', nom: 'Aujourd’hui' },
    { chemin: 'sources', nom: 'Sources' },
    { chemin: 'manuscrit', nom: 'Manuscrit' },
    { chemin: 'livraison', nom: 'Livraison' },
  ];

  protected readonly etat = computed(() => {
    const [job] = this.file.running();
    if (job) return `En cours : ${job.label}`;
    return this.file.paused() && this.file.waiting().length ? 'File suspendue' : '';
  });

  constructor() {
    // Changement d'adresse → ouverture du projet : un effet de bord, pas une
    // synchronisation entre signaux.
    effect(() => {
      const id = Number(this.projet());
      untracked(() => this.workspace.open(id));
    });
  }

  ngOnDestroy(): void {
    this.file.close();
  }
}
