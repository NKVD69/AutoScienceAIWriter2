"""File de travail — schémas `Job`, `JobRequest`, `JobQueue` du contrat."""

from __future__ import annotations

from enum import StrEnum

from pydantic import BaseModel, Field, model_validator

from app.services.export_service import ExportRequest


class JobKind(StrEnum):
    PLAN = "plan"
    DRAFT = "draft"
    REVIEW = "review"
    INGEST = "ingest"
    EXPORT = "export"


class JobStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    DONE = "done"
    FAILED = "failed"
    CANCELLED = "cancelled"
    # Le service s'est arrêté pendant le travail. Rien n'est relancé d'office :
    # l'auteur choisit de reprendre.
    INTERRUPTED = "interrupted"


ACTIVE = frozenset({JobStatus.QUEUED, JobStatus.RUNNING})


class JobRequest(BaseModel):
    kind: JobKind
    # draft
    node_id: int | None = None
    # Réécriture : reprendre les remarques bloquantes et majeures de la relecture.
    use_findings: bool = False
    instructions: str | None = Field(default=None, max_length=4000)
    # draft : relire dans la foulée.
    then_review: bool = True
    # review
    section_id: int | None = None
    # plan
    problematique: str | None = Field(default=None, max_length=1500)
    # export
    export: ExportRequest | None = None

    @model_validator(mode="after")
    def _cible(self) -> JobRequest:
        requis = {
            JobKind.DRAFT: ("node_id", self.node_id),
            JobKind.REVIEW: ("section_id", self.section_id),
            JobKind.EXPORT: ("export", self.export),
        }.get(self.kind)
        if requis and requis[1] is None:
            raise ValueError(f"« {requis[0]} » est requis pour un travail « {self.kind} ».")
        return self


class Job(BaseModel):
    """Un travail de la file. `id` est celui de la tâche persistée."""

    id: int
    project_id: int
    status: JobStatus
    request: JobRequest
    label: str
    node_id: int | None = None
    target_words: int | None = None
    # Étape en cours, en clair pour le programme : writing, reviewing…
    step: str | None = None
    # Mesurés sur le flux du modèle, pas estimés.
    words: int = 0
    attempt: int = 1
    progress: float = 0.0
    created_at: str
    started_at: str | None = None
    finished_at: str | None = None
    # Section produite, ou nom de la livraison.
    section_id: int | None = None
    export_name: str | None = None
    warning: str | None = None
    error: str | None = None


class JobQueue(BaseModel):
    paused: bool
    jobs: list[Job]
    # Travail d'un AUTRE projet qui occupe la machine, le cas échéant.
    busy_elsewhere: bool = False
