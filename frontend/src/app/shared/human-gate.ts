import { Component, input } from '@angular/core';

import { Action } from '../core/action';
import { Notice } from './notice';

/**
 * Porte de validation humaine (ADR-004).
 *
 * Seul composant qui déclenche une approbation ou une validation. Il dit à quoi
 * l'auteur s'engage, et n'agit que sur son clic : jamais au chargement, jamais
 * sur un score, jamais par un raccourci.
 */
@Component({
  selector: 'app-human-gate',
  imports: [Notice],
  template: `
    <p [id]="cible">{{ engagement() }}</p>
    <button
      type="button"
      class="principal"
      [disabled]="blocked() || geste.busy()"
      [attr.aria-describedby]="cible"
      (click)="franchir()"
    >
      {{ geste.busy() ? 'Enregistrement…' : label() }}
    </button>
    <app-notice [error]="geste.error()" />
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px 20px;
    }
    p {
      flex: 1 1 280px;
      color: var(--encre-2);
    }
    app-notice {
      flex-basis: 100%;
    }
  `,
})
export class HumanGate {
  private static compteur = 0;
  protected readonly cible = `engagement-${++HumanGate.compteur}`;
  protected readonly geste = new Action();

  readonly engagement = input.required<string>();
  readonly label = input.required<string>();
  readonly blocked = input(false);
  readonly action = input.required<() => Promise<unknown>>();

  protected franchir(): void {
    void this.geste.run(this.action());
  }
}
