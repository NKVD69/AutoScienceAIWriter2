import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    title: 'Vos mémoires',
    loadComponent: () => import('./screens/projects').then((m) => m.Projects),
  },
  {
    path: 'projets/:projet',
    loadComponent: () => import('./screens/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'aujourdhui' },
      {
        path: 'aujourdhui',
        title: 'Aujourd’hui',
        loadComponent: () => import('./screens/today').then((m) => m.Today),
      },
      {
        path: 'sources',
        title: 'Sources',
        loadComponent: () => import('./screens/sources').then((m) => m.Sources),
      },
      {
        path: 'manuscrit',
        title: 'Manuscrit',
        loadComponent: () => import('./screens/manuscript').then((m) => m.ManuscriptRoute),
      },
      {
        path: 'manuscrit/:noeud',
        title: 'Manuscrit',
        loadComponent: () => import('./screens/manuscript').then((m) => m.ManuscriptRoute),
      },
      {
        path: 'livraison',
        title: 'Livraison',
        loadComponent: () => import('./screens/delivery').then((m) => m.Delivery),
      },
      {
        path: 'libre',
        title: 'Disposition libre',
        loadComponent: () => import('./screens/free-layout').then((m) => m.FreeLayout),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
