"""Modèles de sources et de tâches — schémas `SourceDocument` et `Task`
de `contracts/openapi.yaml`.

`is_preprint` est propagé jusque dans la bibliographie exportée, sans
exception (§7.3) : un lecteur doit pouvoir distinguer une prépublication d'un
article relu par les pairs.
"""

from __future__ import annotations

from enum import StrEnum

from pydantic import BaseModel, Field, model_validator

from app.agents.state import WorkflowState


class SourceKind(StrEnum):
    ARTICLE = "article"
    BOOK = "book"
    THESIS = "thesis"
    REPORT = "report"
    STANDARD = "standard"
    PREPRINT = "preprint"
    OTHER = "other"


class SourceDocument(BaseModel):
    id: int
    kind: SourceKind
    title: str
    authors: str | None = None
    year: int | None = None
    doi: str | None = None
    url: str | None = None
    venue: str | None = None
    is_preprint: bool = False
    file_path: str | None = None
    sha256: str | None = None
    chunk_count: int = 0
    imported_at: str
    approved_at: str | None = None
    # Hors contrat : signale qu'un import a rencontré une source déjà
    # présente, plutôt que d'en créer un doublon silencieux.
    duplicate: bool = False


class SourceUpdate(BaseModel):
    """Correction de la fiche par l'auteur. Un champ absent n'est pas touché."""

    kind: SourceKind | None = None
    title: str | None = Field(default=None, min_length=1, max_length=1000)
    authors: str | None = Field(default=None, max_length=4000)
    year: int | None = Field(default=None, ge=1000, le=2200)
    doi: str | None = Field(default=None, max_length=300)
    url: str | None = Field(default=None, max_length=2000)
    venue: str | None = Field(default=None, max_length=500)
    is_preprint: bool | None = None

    @model_validator(mode="after")
    def _coherence(self) -> SourceUpdate:
        # `None` efface un champ facultatif ; ces trois-là sont obligatoires en base.
        for champ in ("kind", "title", "is_preprint"):
            if champ in self.model_fields_set and getattr(self, champ) is None:
                raise ValueError(f"« {champ} » ne peut pas être vide.")
        # Les deux champs disent la même chose : le type choisi fait foi.
        if self.kind is not None:
            self.is_preprint = self.kind is SourceKind.PREPRINT
        return self


class SearchRequest(BaseModel):
    query: str = Field(min_length=1)
    k: int = Field(default=5, ge=1, le=50)
    year_min: int | None = None
    exclude_preprints: bool = False


# `TaskState` du contrat, en entier. US-102 n'en déclarait qu'un
# sous-ensemble ; US-201 a besoin des seize états. Plutôt que d'en tenir une
# seconde liste — qui finirait par diverger, et dont la forme fonctionnelle
# de `StrEnum` mettrait au passage les valeurs en minuscules — on réutilise
# la définition faisant foi.
TaskState = WorkflowState


class Task(BaseModel):
    id: int
    project_id: int
    state: TaskState
    agent: str | None = None
    progress: float = 0.0
    retry_count: int = 0
    last_error: str | None = None
    created_at: str
    updated_at: str


class TaskEvent(BaseModel):
    """Événement de flux SSE. Types imposés par le contrat."""

    type: str  # state | progress | error | done
    task_id: int
    payload: dict = Field(default_factory=dict)
