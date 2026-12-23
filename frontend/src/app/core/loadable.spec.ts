import { HttpErrorResponse } from '@angular/common/http';

import { Action } from './action';
import { toApiError } from './api-error';
import { Loadable } from './loadable';

describe('Loadable', () => {
  it('ignore une réponse en retard sur une demande plus récente', async () => {
    const donnee = new Loadable<string>();
    let finir: (v: string) => void = () => undefined;
    const lente = donnee.load(() => new Promise<string>((r) => (finir = r)));
    await donnee.load(async () => 'récente');
    finir('ancienne');
    await lente;
    expect(donnee.data()).toBe('récente');
    expect(donnee.loading()).toBe(false);
  });

  it('garde la donnée quand un rechargement échoue', async () => {
    const donnee = new Loadable<string>();
    donnee.set('texte');
    await donnee.load(() => Promise.reject(new HttpErrorResponse({ status: 0 })));
    expect(donnee.data()).toBe('texte');
    expect(donnee.error()?.type).toBe('offline');
  });
});

describe('Action', () => {
  it('ignore un second clic pendant le premier', async () => {
    const geste = new Action();
    let appels = 0;
    const travail = async () => {
      appels++;
      await Promise.resolve();
    };
    const resultats = await Promise.all([geste.run(travail), geste.run(travail)]);
    expect(resultats).toEqual([true, false]);
    expect(appels).toBe(1);
  });
});

describe('toApiError', () => {
  it('conserve le code d’un conflit et le message du service', () => {
    const erreur = new HttpErrorResponse({
      status: 409,
      error: { code: 'FINAL_NOT_READY', message: 'Une section manque.' },
    });
    expect(toApiError(erreur)).toEqual({
      type: 'conflict',
      message: 'Une section manque.',
      code: 'FINAL_NOT_READY',
      currentState: null,
    });
  });
});
