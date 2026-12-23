import { Component, input } from '@angular/core';

import { ApiError } from '../core/api-error';

/** Message d'erreur, là où le geste a échoué. */
@Component({
  selector: 'app-notice',
  template: `
    @if (error(); as e) {
      <p role="alert">{{ e.message }}</p>
    }
  `,
  styles: `
    p {
      padding: 10px 14px;
      border-left: 3px solid var(--rouge);
      background: #f8ece9;
      color: var(--rouge-texte);
      font-size: 14px;
      overflow-wrap: anywhere;
    }
  `,
})
export class Notice {
  readonly error = input.required<ApiError | null>();
}
