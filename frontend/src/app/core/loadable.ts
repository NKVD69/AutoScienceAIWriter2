import { signal } from '@angular/core';

import { ApiError, toApiError } from './api-error';

/**
 * Donnée distante : `data`, `loading` et `error` séparés, en lecture seule.
 *
 * Une réponse en retard sur une demande plus récente est ignorée : changer de
 * section pendant un chargement n'affiche jamais le texte de la précédente.
 */
export class Loadable<T> {
  private readonly _data = signal<T | null>(null);
  private readonly _loading = signal(false);
  private readonly _error = signal<ApiError | null>(null);
  private demande = 0;

  readonly data = this._data.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();

  async load(source: () => Promise<T>): Promise<void> {
    const rang = ++this.demande;
    this._loading.set(true);
    try {
      const valeur = await source();
      if (rang !== this.demande) return;
      this._data.set(valeur);
      this._error.set(null);
    } catch (cause) {
      if (rang !== this.demande) return;
      this._error.set(toApiError(cause));
    } finally {
      if (rang === this.demande) this._loading.set(false);
    }
  }

  set(valeur: T | null): void {
    this.demande++;
    this._data.set(valeur);
    this._loading.set(false);
    this._error.set(null);
  }
}
