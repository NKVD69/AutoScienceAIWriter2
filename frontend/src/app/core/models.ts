/** Schémas de `contracts/openapi.yaml`, réduits à ce que l'interface lit. */

export type AcademicLevel = 'master' | 'ingenieur' | 'doctorat' | 'hdr';

export interface Project {
  id: number;
  name: string;
  subject: string;
  discipline: string | null;
  language: string;
  academic_level: AcademicLevel;
  target_words: number | null;
  created_at: string;
}

export interface ProjectCreate {
  name: string;
  subject: string;
  discipline: string | null;
  academic_level: AcademicLevel;
  target_words: number;
}

export interface Capabilities {
  ollama_available: boolean;
  llm_model_loaded: string | null;
  quarto_version: string | null;
}

export type SourceKind =
  'article' | 'book' | 'thesis' | 'report' | 'standard' | 'preprint' | 'other';

export interface SourceDocument {
  id: number;
  kind: SourceKind;
  title: string;
  authors: string | null;
  year: number | null;
  doi: string | null;
  url: string | null;
  venue: string | null;
  is_preprint: boolean;
  file_path: string | null;
  chunk_count: number;
  approved_at: string | null;
  duplicate?: boolean;
}

export interface SourceUpdate {
  kind: SourceKind;
  title: string;
  authors: string | null;
  year: number | null;
  doi: string | null;
  venue: string | null;
}

export type PlanStatus = 'DRAFT' | 'REVIEW' | 'VALIDATED';
export type SectionStatus =
  'DRAFTING' | 'GUARDRAIL' | 'REVIEWING' | 'CORRECTING' | 'VALIDATED' | 'ORPHANED';

export interface PlanNode {
  id: number;
  parent_id: number | null;
  title: string;
  objective: string;
  target_words: number;
  level: number;
  ordinal: number;
  section_status: SectionStatus | null;
  section_id: number | null;
  quality_score: number | null;
  children: PlanNode[];
}

export interface Plan {
  id: number;
  version: number;
  status: PlanStatus;
  problematique: string;
  research_questions: string[];
  methodology_note: string;
  nodes: PlanNode[];
}

export interface PlanNodeEdit {
  title: string;
  objective: string;
  target_words: number;
}

export interface Citation {
  id: number;
  source_id: number;
  chunk_id: number | null;
  bibtex_key: string;
  locator: string | null;
  verified: boolean;
  withdrawn_at: string | null;
}

export type SectionOrigin = 'generated' | 'manual' | 'restored';

export interface DraftSection {
  id: number;
  plan_node_id: number | null;
  content_qmd: string;
  status: SectionStatus;
  quality_score: number | null;
  version: number;
  origin: SectionOrigin;
  citations: Citation[];
}

export interface SectionVersion {
  id: number;
  version: number;
  status: SectionStatus;
  origin: SectionOrigin;
  words: number;
  quality_score: number | null;
  generated_at: string | null;
}

export type ClaimKind = 'sourced' | 'synthesis' | 'hypothesis' | 'limitation';

export interface ClaimSource {
  source_id: number;
  title: string;
  authors: string | null;
  year: number | null;
  is_preprint: boolean;
  chunk_id: number;
  excerpt: string;
  page_start: number | null;
  page_end: number | null;
}

export interface Claim {
  id: number;
  ordinal: number;
  text: string;
  kind: ClaimKind;
  citation_keys: string[];
  start: number | null;
  end: number | null;
  sources: ClaimSource[];
}

export type Severity = 'blocking' | 'major' | 'minor' | 'suggestion';

export interface Finding {
  severity: Severity;
  category: string;
  excerpt: string;
  message: string;
  suggestion: string | null;
}

export interface ReviewReport {
  id: number;
  draft_section_id: number;
  findings: Finding[];
  overall_score: number;
}

export type JobKind = 'plan' | 'draft' | 'review' | 'ingest' | 'export';
export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';

export type ExportFormat = 'pdf' | 'docx' | 'html';

export interface ExportRequest {
  formats: ExportFormat[];
  final: boolean;
}

export type JobRequest =
  | { kind: 'plan'; problematique?: string | null }
  | { kind: 'draft'; node_id: number; use_findings?: boolean; instructions?: string | null }
  | { kind: 'review'; section_id: number }
  | { kind: 'ingest' }
  | { kind: 'export'; export: ExportRequest };

export interface Job {
  id: number;
  status: JobStatus;
  request: { kind: JobKind };
  label: string;
  node_id: number | null;
  target_words: number | null;
  step: 'writing' | 'reviewing' | 'indexing' | 'compiling' | null;
  words: number;
  attempt: number;
  progress: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  section_id: number | null;
  export_name: string | null;
  warning: string | null;
  error: string | null;
}

export interface JobQueue {
  paused: boolean;
  jobs: Job[];
  busy_elsewhere: boolean;
}

export type IssueKind =
  | 'no_plan'
  | 'plan_not_validated'
  | 'quarto_missing'
  | 'unverified_citation'
  | 'unknown_key'
  | 'missing_section'
  | 'unvalidated_section'
  | 'preprint_cited'
  | 'source_without_year';

export interface CheckIssue {
  kind: IssueKind;
  blocks: 'preview' | 'final' | 'none';
  node_id: number | null;
  section_id: number | null;
  source_id: number | null;
  citation_id: number | null;
  title: string | null;
  detail: string | null;
}

export interface ExportCheck {
  preview_ready: boolean;
  final_ready: boolean;
  quarto_version: string | null;
  sections_total: number;
  sections_validated: number;
  sources_cited: number;
  issues: CheckIssue[];
}

export interface ExportSummary {
  name: string;
  started_at: string;
  status: 'OK' | 'PARTIEL' | 'ECHEC';
  final: boolean;
  files: string[];
  sections_included: number;
  sections_missing: number;
  error: string | null;
}
