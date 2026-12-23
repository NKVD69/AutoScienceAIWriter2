"""Endpoints de section — US-301.

La demande de rédaction sur un plan non validé répond 409 en nommant l'état
courant et l'état requis. Ce contrôle vient de `plan_service` : il s'applique
donc aussi bien à cet appel HTTP qu'à un appel interne du graphe. Le
réimplémenter ici en ferait une politesse de frontière plutôt qu'une règle.
"""

from __future__ import annotations

import aiosqlite
from fastapi import APIRouter, Query, status

from app.core.errors import ProjectNotFoundError
from app.core.logging import get_logger
from app.db import registry
from app.db.pool import get_pool
from app.models.review import ReviewReportOut
from app.models.section import DraftSectionOut, SectionUpdate, SectionVersion
from app.models.source import Task, TaskState
from app.services import claim_service, review_service, section_service, task_service
from app.services.claim_service import ClaimOut

logger = get_logger(__name__)
router = APIRouter(tags=["sections"])


async def _project_conn(project_id: int) -> aiosqlite.Connection:
    async with registry.connect_registry() as reg:
        ref = await registry.get(reg, project_id)
    if ref is None:
        raise ProjectNotFoundError.unknown(project_id)
    return await get_pool().acquire(project_id, ref.db_path)


@router.post(
    "/projects/{project_id}/sections/{node_id}/draft",
    response_model=Task,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Rédiger une section",
)
async def draft(project_id: int, node_id: int) -> Task:
    """Opération longue : ~15 minutes pour 1 500 mots (ADR-015).

    Les tokens sont diffusés sur `/tasks/id/stream` pendant la génération ;
    le verdict des garde-fous n'arrive qu'à la fin.
    """
    from app.llm.manager import build_manager

    conn = await _project_conn(project_id)
    tache = await task_service.create(conn, project_id, TaskState.SECTION_DRAFTING, agent="writer")

    manager = build_manager()
    await manager.startup()
    await section_service.draft_section(conn, project_id, node_id, manager, task_id=tache.id)
    return await task_service.get(conn, tache.id) or tache


@router.get(
    "/projects/{project_id}/sections/{section_id}",
    response_model=DraftSectionOut,
    summary="Contenu d'une section",
)
async def read_section(project_id: int, section_id: int) -> DraftSectionOut:
    conn = await _project_conn(project_id)
    return await section_service.get(conn, section_id)


@router.put(
    "/projects/{project_id}/sections/{section_id}",
    response_model=DraftSectionOut,
    summary="Remplacer le contenu d'une section",
)
async def update_section(
    project_id: int, section_id: int, payload: SectionUpdate
) -> DraftSectionOut:
    """Édition manuelle. Dévérifie les citations disparues, n'en supprime aucune."""
    conn = await _project_conn(project_id)
    return await section_service.update_content(conn, project_id, section_id, payload)


@router.post(
    "/projects/{project_id}/sections/{section_id}/review",
    response_model=Task,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Relire une section",
)
async def review(
    project_id: int, section_id: int, auto_correct: bool = Query(default=False)
) -> Task:
    """Relecture du FOND. Ne valide jamais la section (ADR-004) : elle conseille.

    `auto_correct` est faux par défaut — la correction automatique n'est jamais
    implicite. Avec, le rédacteur est relancé sur les seuls constats bloquants
    et majeurs, jusqu'à convergence ou plafond.
    """
    from app.llm.manager import build_manager

    conn = await _project_conn(project_id)
    tache = await task_service.create(
        conn, project_id, TaskState.SECTION_REVIEWING, agent="reviewer"
    )

    manager = build_manager()
    await manager.startup()
    await review_service.run_review(
        conn, project_id, section_id, manager, auto_correct=auto_correct, task_id=tache.id
    )
    return await task_service.get(conn, tache.id) or tache


@router.get(
    "/projects/{project_id}/sections/{section_id}/review",
    response_model=ReviewReportOut,
    summary="Dernier rapport de relecture d'une section",
)
async def read_review(project_id: int, section_id: int) -> ReviewReportOut:
    conn = await _project_conn(project_id)
    return await review_service.last_report(conn, section_id)


@router.post(
    "/projects/{project_id}/sections/{section_id}/validate",
    response_model=DraftSectionOut,
    summary="Valider une section — porte humaine",
)
async def validate_section(project_id: int, section_id: int) -> DraftSectionOut:
    """Appelé par l'auteur, et par lui seul. La file de travail ne l'appelle jamais."""
    conn = await _project_conn(project_id)
    return await section_service.validate(conn, project_id, section_id)


@router.get(
    "/projects/{project_id}/sections/{section_id}/claims",
    response_model=list[ClaimOut],
    summary="Nature et sources des affirmations d'une section",
)
async def read_claims(project_id: int, section_id: int) -> list[ClaimOut]:
    conn = await _project_conn(project_id)
    section = await section_service.get(conn, section_id)
    return await claim_service.for_section(conn, section_id, section.content_qmd)


@router.get(
    "/projects/{project_id}/sections/{node_id}/versions",
    response_model=list[SectionVersion],
    summary="Versions d'un nœud, de la plus récente à la plus ancienne",
)
async def read_versions(project_id: int, node_id: int) -> list[SectionVersion]:
    conn = await _project_conn(project_id)
    return await section_service.version_list(conn, node_id)


@router.post(
    "/projects/{project_id}/sections/{section_id}/restore",
    response_model=DraftSectionOut,
    status_code=status.HTTP_201_CREATED,
    summary="Reprendre une version antérieure",
)
async def restore(project_id: int, section_id: int) -> DraftSectionOut:
    """Crée une nouvelle version au texte de celle-ci. Aucune n'est effacée."""
    conn = await _project_conn(project_id)
    return await section_service.restore(conn, project_id, section_id)


@router.post(
    "/projects/{project_id}/sections/{section_id}/citations/{citation_id}/withdraw",
    response_model=DraftSectionOut,
    summary="Confirmer le retrait d'une citation",
)
async def withdraw_citation(project_id: int, section_id: int, citation_id: int) -> DraftSectionOut:
    conn = await _project_conn(project_id)
    return await section_service.withdraw_citation(conn, project_id, section_id, citation_id)


@router.get(
    "/projects/{project_id}/sections/{node_id}/reviews",
    response_model=list[ReviewReportOut],
    summary="Historique des rapports de relecture d'un nœud",
)
async def read_reviews(project_id: int, node_id: int) -> list[ReviewReportOut]:
    """Tous les rapports du nœud, versions confondues : de quoi comparer."""
    conn = await _project_conn(project_id)
    return await review_service.reports_for_node(conn, node_id)
