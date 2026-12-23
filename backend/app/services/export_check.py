"""Contrôle avant livraison, et relecture des livraisons passées — US-UI-004.

L'export refusait déjà une citation non vérifiée, mais au moment de compiler.
Ce module répond avant : ce qui empêche un aperçu, ce qui empêche une version
finale, et ce qu'il est utile de savoir sans que cela bloque.

**La version finale est contrôlée ici, pas dans l'interface.** Un bouton grisé
n'est pas un contrôle : `run_export` appelle `assert_final`.
"""

from __future__ import annotations

import asyncio
import json
import re
from pathlib import Path
from typing import Literal

import aiosqlite
from pydantic import BaseModel, ValidationError

from app.core.config import get_settings
from app.core.errors import AppError, NotFoundError
from app.core.logging import get_logger
from app.export import quarto
from app.export.assembler import flatten
from app.export.bibliography import cited_sources, includable_sections
from app.models.plan import PlanStatus
from app.models.section import SectionStatus
from app.services import plan_service, section_service
from app.services.export_service import REPORT_FILENAME, ExportReport

logger = get_logger(__name__)

EXPORT_NAME = re.compile(r"^\d{8}T\d{6}Z(-\d+)?$")

IssueKind = Literal[
    "no_plan",
    "plan_not_validated",
    "quarto_missing",
    "unverified_citation",
    "unknown_key",
    "missing_section",
    "unvalidated_section",
    "preprint_cited",
    "source_without_year",
]


class CheckIssue(BaseModel):
    kind: IssueKind
    # `preview` : empêche tout export. `final` : seulement la version finale.
    # `none` : à savoir.
    blocks: Literal["preview", "final", "none"]
    node_id: int | None = None
    section_id: int | None = None
    source_id: int | None = None
    citation_id: int | None = None
    title: str | None = None
    detail: str | None = None


class ExportCheck(BaseModel):
    preview_ready: bool
    final_ready: bool
    quarto_version: str | None
    sections_total: int = 0
    sections_validated: int = 0
    sources_cited: int = 0
    issues: list[CheckIssue] = []


class FinalNotReadyError(AppError):
    code = "FINAL_NOT_READY"
    status_code = 409

    def __init__(self, issues: list[CheckIssue]) -> None:
        super().__init__(
            f"{len(issues)} point(s) à régler avant une version finale.",
            issues=[i.model_dump() for i in issues],
        )


async def _version_quarto() -> str | None:
    try:
        return await quarto.quarto_version()
    except AppError:
        return None


async def check(conn: aiosqlite.Connection, project_id: int) -> ExportCheck:
    version = await _version_quarto()
    points: list[CheckIssue] = []
    if version is None:
        points.append(CheckIssue(kind="quarto_missing", blocks="preview"))

    plan = await plan_service.current_plan(conn, project_id)
    if plan is None:
        points.append(CheckIssue(kind="no_plan", blocks="preview"))
        return _bilan(points, version)
    if plan.status is not PlanStatus.VALIDATED:
        points.append(CheckIssue(kind="plan_not_validated", blocks="final"))

    incluses = await includable_sections(conn)
    validees = 0
    retenues: list[int] = []
    feuilles = 0
    for noeud in flatten(plan.nodes):
        feuille = not noeud.children
        feuilles += feuille
        section_id = incluses.get(noeud.id)
        if section_id is None:
            if feuille:
                points.append(
                    CheckIssue(
                        kind="missing_section",
                        blocks="final",
                        node_id=noeud.id,
                        title=noeud.title,
                    )
                )
            continue
        retenues.append(section_id)
        section = await section_service.get(conn, section_id)
        lieu = {"node_id": noeud.id, "section_id": section_id, "title": noeud.title}
        if section.status is SectionStatus.VALIDATED:
            validees += feuille
        else:
            points.append(CheckIssue(kind="unvalidated_section", blocks="final", **lieu))

        vues: set[str] = set()
        for citation in section.citations:
            if citation.verified or citation.withdrawn_at or citation.bibtex_key in vues:
                continue
            vues.add(citation.bibtex_key)
            points.append(
                CheckIssue(
                    kind="unverified_citation",
                    blocks="preview",
                    source_id=citation.source_id,
                    citation_id=citation.id,
                    detail=citation.bibtex_key,
                    **lieu,
                )
            )
        for cle in sorted(section_service.unknown_keys(section)):
            points.append(CheckIssue(kind="unknown_key", blocks="final", detail=cle, **lieu))

    sources = await cited_sources(conn, retenues)
    for source in sources:
        reference = {"source_id": source.source_id, "title": source.title}
        if source.is_preprint:
            points.append(CheckIssue(kind="preprint_cited", blocks="none", **reference))
        if source.year is None:
            points.append(CheckIssue(kind="source_without_year", blocks="none", **reference))

    bilan = _bilan(points, version)
    bilan.sections_total = feuilles
    bilan.sections_validated = validees
    bilan.sources_cited = len(sources)
    return bilan


def _bilan(points: list[CheckIssue], version: str | None) -> ExportCheck:
    return ExportCheck(
        preview_ready=not any(p.blocks == "preview" for p in points),
        final_ready=not any(p.blocks != "none" for p in points),
        quarto_version=version,
        issues=points,
    )


async def assert_final(conn: aiosqlite.Connection, project_id: int) -> None:
    bilan = await check(conn, project_id)
    if not bilan.final_ready:
        raise FinalNotReadyError([p for p in bilan.issues if p.blocks != "none"])


# --- Livraisons passées ---------------------------------------------------


class ExportSummary(BaseModel):
    """Une livraison passée, lue dans son rapport. Les chemins du poste n'en sortent pas."""

    name: str
    started_at: str
    status: str
    final: bool
    files: list[str]
    sections_included: int
    sections_missing: int
    error: str | None = None


def _lire(repertoire: Path) -> ExportSummary | None:
    try:
        brut = json.loads((repertoire / REPORT_FILENAME).read_text(encoding="utf-8"))
        rapport = ExportReport.model_validate(brut)
    except (OSError, ValueError, ValidationError):
        logger.debug("Rapport d'export illisible : %s", repertoire.name)
        return None
    return ExportSummary(
        name=repertoire.name,
        started_at=rapport.started_at,
        status=rapport.status,
        final=rapport.final,
        files=[Path(f).name for f in rapport.outputs if (repertoire / Path(f).name).is_file()],
        sections_included=len(rapport.sections_included),
        sections_missing=len(rapport.sections_missing),
        error=rapport.error or rapport.latex_error,
    )


def _lister(project_id: int) -> list[ExportSummary]:
    racine = get_settings().exports_dir(project_id)
    if not racine.is_dir():
        return []
    noms = sorted((p for p in racine.iterdir() if EXPORT_NAME.fullmatch(p.name)), reverse=True)
    return [r for r in map(_lire, noms) if r is not None]


async def past_exports(project_id: int) -> list[ExportSummary]:
    return await asyncio.to_thread(_lister, project_id)


async def export_file(project_id: int, name: str, filename: str) -> Path:
    """Fichier d'une livraison. Seuls les noms que son rapport déclare sont servis."""
    if EXPORT_NAME.fullmatch(name):
        repertoire = get_settings().exports_dir(project_id) / name
        rapport = await asyncio.to_thread(_lire, repertoire)
        if rapport is not None and filename in rapport.files:
            return repertoire / filename
    raise NotFoundError("Ce fichier n'existe pas dans cette livraison.", export=name)
