import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import {
  Capabilities,
  Claim,
  DraftSection,
  ExportCheck,
  ExportSummary,
  Job,
  JobQueue,
  JobRequest,
  Plan,
  PlanNodeEdit,
  Project,
  ProjectCreate,
  ReviewReport,
  SectionVersion,
  SourceDocument,
  SourceUpdate,
} from './models';

const BASE = '/api/v1';

/** Un appel par opération du contrat. Aucune règle métier ici. */
@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);

  private get<T>(chemin: string): Promise<T> {
    return firstValueFrom(this.http.get<T>(BASE + chemin));
  }
  private post<T>(chemin: string, corps: unknown = null): Promise<T> {
    return firstValueFrom(this.http.post<T>(BASE + chemin, corps));
  }
  private put<T>(chemin: string, corps: unknown): Promise<T> {
    return firstValueFrom(this.http.put<T>(BASE + chemin, corps));
  }
  private delete<T>(chemin: string): Promise<T> {
    return firstValueFrom(this.http.delete<T>(BASE + chemin));
  }

  capabilities = () => this.get<Capabilities>('/system/capabilities');

  projects = () => this.get<Project[]>('/projects');
  project = (p: number) => this.get<Project>(`/projects/${p}`);
  createProject = (corps: ProjectCreate) => this.post<Project>('/projects', corps);
  layout = (p: number) => this.get<{ layout: object | null }>(`/projects/${p}/layout`);
  saveLayout = (p: number, layout: object | null) =>
    this.put<unknown>(`/projects/${p}/layout`, { layout });

  sources = (p: number) => this.get<SourceDocument[]>(`/projects/${p}/sources`);
  importSource(p: number, fichier: File): Promise<SourceDocument> {
    const corps = new FormData();
    corps.append('file', fichier);
    return this.post<SourceDocument>(`/projects/${p}/sources`, corps);
  }
  updateSource = (p: number, s: number, corps: SourceUpdate) =>
    firstValueFrom(this.http.patch<SourceDocument>(`${BASE}/projects/${p}/sources/${s}`, corps));
  approveSource = (p: number, s: number) =>
    this.post<SourceDocument>(`/projects/${p}/sources/${s}/approve`);
  deleteSource = (p: number, s: number) => this.delete<void>(`/projects/${p}/sources/${s}`);

  plan = (p: number) => this.get<Plan>(`/projects/${p}/plan`);
  validatePlan = (p: number) => this.post<Plan>(`/projects/${p}/plan/validate`);
  updateNode = (p: number, n: number, corps: PlanNodeEdit) =>
    this.put<Plan>(`/projects/${p}/plan/nodes/${n}`, corps);
  addNode = (p: number, corps: PlanNodeEdit & { parent_id: number | null }) =>
    this.post<Plan>(`/projects/${p}/plan/nodes`, corps);
  deleteNode = (p: number, n: number, force: boolean) =>
    this.delete<Plan>(`/projects/${p}/plan/nodes/${n}?force=${force}`);
  reorder = (p: number, items: { node_id: number; parent_id: number | null; ordinal: number }[]) =>
    this.post<Plan>(`/projects/${p}/plan/reorder`, { items });

  section = (p: number, s: number) => this.get<DraftSection>(`/projects/${p}/sections/${s}`);
  saveSection = (p: number, s: number, content_qmd: string) =>
    this.put<DraftSection>(`/projects/${p}/sections/${s}`, { content_qmd });
  claims = (p: number, s: number) => this.get<Claim[]>(`/projects/${p}/sections/${s}/claims`);
  versions = (p: number, n: number) =>
    this.get<SectionVersion[]>(`/projects/${p}/sections/${n}/versions`);
  reviews = (p: number, n: number) =>
    this.get<ReviewReport[]>(`/projects/${p}/sections/${n}/reviews`);
  restoreSection = (p: number, s: number) =>
    this.post<DraftSection>(`/projects/${p}/sections/${s}/restore`);
  validateSection = (p: number, s: number) =>
    this.post<DraftSection>(`/projects/${p}/sections/${s}/validate`);
  withdrawCitation = (p: number, s: number, c: number) =>
    this.post<DraftSection>(`/projects/${p}/sections/${s}/citations/${c}/withdraw`);

  jobs = (p: number) => this.get<JobQueue>(`/projects/${p}/jobs`);
  submitJob = (p: number, corps: JobRequest) => this.post<Job>(`/projects/${p}/jobs`, corps);
  cancelJob = (p: number, j: number) => this.delete<void>(`/projects/${p}/jobs/${j}`);
  retryJob = (p: number, j: number) => this.post<Job>(`/projects/${p}/jobs/${j}/retry`);
  pauseJobs = (p: number, paused: boolean) =>
    this.put<JobQueue>(`/projects/${p}/jobs/paused`, { paused });

  exportCheck = (p: number) => this.get<ExportCheck>(`/projects/${p}/export/check`);
  exports = (p: number) => this.get<ExportSummary[]>(`/projects/${p}/exports`);
}

/** Adresse du PDF importé, ouverte à la bonne page par le lecteur du navigateur. */
export function sourceFileUrl(projet: number, source: number, page?: number | null): string {
  return `${BASE}/projects/${projet}/sources/${source}/file${page ? `#page=${page}` : ''}`;
}

export function exportFileUrl(projet: number, livraison: string, fichier: string): string {
  const nom = encodeURIComponent;
  return `${BASE}/projects/${projet}/exports/${nom(livraison)}/${nom(fichier)}`;
}
