import {
  AfterViewInit,
  ApplicationRef,
  Component,
  ComponentRef,
  ElementRef,
  EnvironmentInjector,
  OnDestroy,
  Type,
  createComponent,
  inject,
  viewChild,
} from '@angular/core';
import { DockviewApi, SerializedDockview, createDockview, themeLight } from 'dockview';

import { Action } from '../core/action';
import { Api } from '../core/api';
import { Notice } from '../shared/notice';
import { ProjectStore } from '../stores/project.store';
import { Space, Workspace } from '../stores/workspace.service';
import { Delivery } from './delivery';
import { Manuscript } from './manuscript';
import { QueuePanel } from './queue-panel';
import { Sources } from './sources';
import { Today } from './today';

type Panel = Space | 'file';

const PANNEAUX: Record<Panel, { title: string; component: Type<unknown> }> = {
  manuscrit: { title: 'Manuscrit', component: Manuscript },
  aujourdhui: { title: 'Aujourd’hui', component: Today },
  sources: { title: 'Sources', component: Sources },
  livraison: { title: 'Livraison', component: Delivery },
  file: { title: 'File de travail', component: QueuePanel },
};
const DELAI_ENREGISTREMENT = 800;

/** Feuille de Dockview : 160 Ko, chargés seulement par qui ouvre cette disposition. */
async function chargerStyles(): Promise<void> {
  if (document.querySelector('link[href="dockview.css"]')) return;
  const lien = document.createElement('link');
  lien.rel = 'stylesheet';
  lien.href = 'dockview.css';
  await new Promise<void>((suite) => {
    lien.onload = lien.onerror = () => suite();
    document.head.appendChild(lien);
  });
}

/** Les mêmes écrans en panneaux déplaçables. La disposition est gardée par projet. */
@Component({
  selector: 'app-free-layout',
  imports: [Notice],
  template: `
    <div class="barre">
      <p class="discret">
        Déplacez un onglet pour réorganiser l’écran. La disposition est gardée avec le mémoire.
      </p>
      @for (p of noms; track p) {
        <button type="button" class="lien" (click)="ouvrir(p)">{{ panneaux[p].title }}</button>
      }
      <button type="button" (click)="retablir()">Rétablir</button>
    </div>
    <app-notice [error]="geste.error()" />
    <div #zone class="zone"></div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: calc(100vh - 57px);
    }
    .barre {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 18px;
      padding: 8px 32px;
    }
    .barre p {
      flex: 1 1 300px;
    }
    .zone {
      flex: 1;
      min-height: 0;
    }
  `,
})
export class FreeLayout implements AfterViewInit, OnDestroy {
  private readonly api = inject(Api);
  private readonly projet = inject(ProjectStore);
  private readonly workspace = inject(Workspace);
  private readonly app = inject(ApplicationRef);
  private readonly injecteur = inject(EnvironmentInjector);
  private readonly zone = viewChild.required<ElementRef<HTMLElement>>('zone');
  protected readonly geste = new Action();
  protected readonly panneaux = PANNEAUX;
  protected readonly noms = Object.keys(PANNEAUX) as Panel[];

  private dock: DockviewApi | null = null;
  private minuterie: ReturnType<typeof setTimeout> | undefined;
  private id = 0;

  async ngAfterViewInit(): Promise<void> {
    this.id = this.projet.id();
    let enregistree: object | null = null;
    await this.geste.run(async () => {
      await chargerStyles();
      enregistree = (await this.api.layout(this.id)).layout;
    });
    if (this.app.destroyed || this.detruit) return;

    const dock = createDockview(this.zone().nativeElement, {
      theme: themeLight,
      createComponent: ({ name }) => this.panneau(name as Panel),
    });
    this.dock = dock;
    if (!enregistree || !this.restaurer(dock, enregistree)) this.disposer(dock);
    dock.onDidLayoutChange(() => this.programmer());
    this.workspace.usePanels((space) => this.ouvrir(space));
  }

  private detruit = false;
  ngOnDestroy(): void {
    this.detruit = true;
    this.workspace.usePanels(null);
    if (this.minuterie !== undefined) this.enregistrer();
    this.dock?.dispose();
    this.dock = null;
  }

  private panneau(nom: Panel) {
    const element = document.createElement('div');
    element.style.cssText = 'height:100%;overflow:auto;background:var(--papier)';
    if (nom === 'file') element.style.padding = '20px 24px';
    let vue: ComponentRef<unknown> | null = null;
    return {
      element,
      init: () => {
        const hote = document.createElement('div');
        element.appendChild(hote);
        vue = createComponent(PANNEAUX[nom].component, {
          environmentInjector: this.injecteur,
          hostElement: hote,
        });
        this.app.attachView(vue.hostView);
      },
      dispose: () => {
        vue?.destroy();
        vue = null;
      },
    };
  }

  private restaurer(dock: DockviewApi, disposition: object): boolean {
    try {
      dock.fromJSON(disposition as SerializedDockview);
      return dock.panels.length > 0;
    } catch {
      // Écrite par une autre version : la disposition par défaut vaut mieux.
      dock.clear();
      return false;
    }
  }

  private disposer(dock: DockviewApi): void {
    const ajouter = (nom: Panel, position?: object) =>
      dock.addPanel({ id: nom, component: nom, title: PANNEAUX[nom].title, ...position });
    ajouter('manuscrit');
    ajouter('aujourdhui', { position: { referencePanel: 'manuscrit', direction: 'within' } });
    ajouter('sources', { position: { referencePanel: 'manuscrit', direction: 'right' } });
    ajouter('livraison', { position: { referencePanel: 'sources', direction: 'within' } });
    ajouter('file', { position: { referencePanel: 'sources', direction: 'below' } });
    dock.getPanel('sources')?.api.setActive();
    dock.getPanel('manuscrit')?.api.setActive();
  }

  protected ouvrir(nom: Panel): void {
    const existant = this.dock?.getPanel(nom);
    if (existant) existant.api.setActive();
    else this.dock?.addPanel({ id: nom, component: nom, title: PANNEAUX[nom].title });
  }
  protected retablir(): void {
    if (!this.dock) return;
    this.dock.clear();
    this.disposer(this.dock);
  }

  private programmer(): void {
    clearTimeout(this.minuterie);
    this.minuterie = setTimeout(() => this.enregistrer(), DELAI_ENREGISTREMENT);
  }
  private enregistrer(): void {
    clearTimeout(this.minuterie);
    this.minuterie = undefined;
    const disposition = this.dock?.toJSON() ?? null;
    void this.geste.run(() => this.api.saveLayout(this.id, disposition));
  }
}
