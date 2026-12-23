import { Injectable, computed, inject } from '@angular/core';

import { Api } from '../core/api';
import { Loadable } from '../core/loadable';
import { ExportCheck, ExportSummary } from '../core/models';

@Injectable({ providedIn: 'root' })
export class DeliveryStore {
  private readonly api = inject(Api);
  private readonly _check = new Loadable<ExportCheck>();
  private readonly _exports = new Loadable<ExportSummary[]>();
  private projet = 0;

  readonly check = this._check.data;
  readonly checking = this._check.loading;
  readonly error = computed(() => this._check.error() ?? this._exports.error());
  readonly exports = computed(() => this._exports.data() ?? []);

  open(projet: number): void {
    this.projet = projet;
    this._check.set(null);
    this._exports.set(null);
    void this.reload();
  }

  async reload(): Promise<void> {
    await Promise.all([
      this._check.load(() => this.api.exportCheck(this.projet)),
      this._exports.load(() => this.api.exports(this.projet)),
    ]);
  }
}
