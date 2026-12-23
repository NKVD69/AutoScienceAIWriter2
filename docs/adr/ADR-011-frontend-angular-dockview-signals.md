# ADR-011 — Frontend Angular avec Dockview et Signals

- **Statut :** Accepté
- **Date :** 2026-09-05

## Contexte

Le frontend Angular est une contrainte d'entrée du projet. L'interface visée est
un IDE : panneaux redimensionnables et détachables (plan, éditeur, sources, code,
console, relecture), état partagé et fortement réactif, flux de tokens en
streaming pendant la génération.

## Décision

1. **Angular standalone components**, sans NgModules.
2. **Signals** comme mécanisme d'état par défaut ; RxJS conservé pour les flux
   véritables (streaming SSE, WebSocket).
3. **Dockview** pour la disposition en panneaux dockables, persistée par projet.
4. **Monaco Editor** pour le code, éditeur dédié pour le `.qmd` (ADR-006).
5. Aucun état métier dans les composants : un `store` par domaine, exposé en
   signaux en lecture seule.

## Amendement du 2026-12-23 — disposition par défaut

La disposition par défaut n'est plus une grille de panneaux mais quatre espaces :
**Aujourd'hui**, **Sources**, **Manuscrit**, **Livraison**. Rédiger une section prend
environ un quart d'heure : l'auteur a besoin de savoir ce qui attend sa décision et
ce que la machine fait, plus que de sept panneaux ouverts à la fois.

Dockview est conservé comme **disposition libre**, en option : les mêmes écrans en
panneaux déplaçables, disposition persistée par projet (point 3 inchangé).

Trois écarts assumés à la livraison de US-801 :

- l'avancement est lu par interrogation de la file (`GET /projects/{id}/jobs`), pas
  par SSE : la file survit à la fermeture de la page, un flux non ;
- le texte se retouche dans un champ simple ; Monaco et l'éditeur `.qmd` restent
  à US-UI-003 et US-UI-002 ;
- les tests s'exécutent avec Vitest et jsdom, l'outillage par défaut d'Angular 22.

## Options écartées

| Option | Motif |
|---|---|
| NgRx | Cérémonie disproportionnée pour un mono-utilisateur local |
| Golden Layout | Maintenance irrégulière, intégration Angular fragile |
| Grille CSS maison | Redimensionnement et détachement à réimplémenter |
| RxJS partout | Signals plus simples et plus performants pour l'état synchrone |

## Conséquences

La disposition des panneaux fait partie de l'état de projet et doit être versionnée
avec lui. Le streaming de tokens exige un pont SSE → signal soigneusement testé :
c'est le point d'intégration le plus fragile du frontend.

## Vérification

`frontend/src/**/*.spec.ts` · `backend/tests/tests_api/test_interface_api.py`

`test_sse_stream_to_signal_bridge` est sans objet tant que l'avancement est lu par
interrogation.
