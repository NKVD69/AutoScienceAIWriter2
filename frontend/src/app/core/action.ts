import { signal } from '@angular/core';

import { ApiError, toApiError } from './api-error';

/** Un geste de l'auteur : en cours, réussi ou expliqué. */
export class Action {
  private readonly _busy = signal(false);
  private readonly _error = signal<ApiError | null>(null);
  readonly busy = this._busy.asReadonly();
  readonly error = this._error.asReadonly();

  /** Rend `true` si le geste a abouti. Un second clic pendant le premier est ignoré. */
  async run(geste: () => Promise<unknown>): Promise<boolean> {
    if (this._busy()) return false;
    this._busy.set(true);
    this._error.set(null);
    try {
      await geste();
      return true;
    } catch (cause) {
      this._error.set(toApiError(cause));
      return false;
    } finally {
      this._busy.set(false);
    }
  }

  clear(): void {
    this._error.set(null);
  }
}
