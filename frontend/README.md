# Interface

Angular 22, composants autonomes, état en signaux, sans zone.js
([ADR-011](../docs/adr/ADR-011-frontend-angular-dockview-signals.md)).

## Travailler dessus

Démarrez le service (voir le [README](../README.md) principal), puis :

```bash
npm ci
npm start        # http://localhost:4200, /api est relayé vers le port 8000
```

Avant de proposer un changement :

```bash
npm run build
npm run lint
npm test -- --watch=false
```

## Organisation

| Dossier | Contenu |
|---|---|
| `core/` | Types du contrat, appels à l'API, fonctions pures (rendu Quarto, différences, numérotation) |
| `stores/` | Un store par domaine, exposé en lecture seule |
| `shared/` | Message d'erreur et porte de validation humaine |
| `screens/` | Les quatre espaces, la file de travail et la disposition libre |

## Règles à garder

- `HumanGate` est le seul composant qui déclenche une validation ou une approbation.
- Aucun état n'est écrit dans le navigateur : la disposition va dans le projet.
- Le texte généré est affiché par interpolation, jamais par `innerHTML`.
- Une couleur est toujours doublée d'un mot ou d'une forme.
- Pas de pourcentage global ni de date de fin : le moteur ne sait pas les prédire.

## Pas encore branché

Recherche bibliographique en ligne, consentements, contrôle de similarité, code et
figures, éditeur Monaco, rédaction de la déclaration d'usage de l'IA.
