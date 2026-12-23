import { TestBed } from '@angular/core/testing';

import { HumanGate } from './human-gate';

describe('HumanGate', () => {
  const monter = async (blocked: boolean) => {
    let appels = 0;
    const vue = TestBed.createComponent(HumanGate);
    vue.componentRef.setInput('engagement', 'Vous assumez ce contenu.');
    vue.componentRef.setInput('label', 'Valider');
    vue.componentRef.setInput('blocked', blocked);
    vue.componentRef.setInput('action', async () => appels++);
    await vue.whenStable();
    const bouton = vue.nativeElement.querySelector('button') as HTMLButtonElement;
    return { vue, bouton, appels: () => appels };
  };

  it('n’agit que sur le clic, et dit à quoi l’auteur s’engage', async () => {
    const { vue, bouton, appels } = await monter(false);
    expect(appels()).toBe(0);
    const id = bouton.getAttribute('aria-describedby');
    expect(vue.nativeElement.querySelector(`#${id}`).textContent).toBe('Vous assumez ce contenu.');
    bouton.click();
    await vue.whenStable();
    expect(appels()).toBe(1);
  });

  it('reste fermée quand un point bloque', async () => {
    const { bouton, appels } = await monter(true);
    bouton.click();
    expect(appels()).toBe(0);
  });
});
