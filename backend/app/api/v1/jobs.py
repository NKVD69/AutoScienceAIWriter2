"""File de travail du projet — US-801, schémas `Job` et `JobQueue` du contrat."""

from __future__ import annotations

import aiosqlite
from fastapi import APIRouter, Response, status
from pydantic import BaseModel

from app.core.errors import ProjectNotFoundError
from app.db import registry
from app.db.pool import get_pool
from app.models.job import Job, JobQueue, JobRequest
from app.services import job_service

router = APIRouter(tags=["jobs"])


class PauseRequest(BaseModel):
    paused: bool


async def _project_conn(project_id: int) -> aiosqlite.Connection:
    async with registry.connect_registry() as reg:
        ref = await registry.get(reg, project_id)
    if ref is None:
        raise ProjectNotFoundError.unknown(project_id)
    return await get_pool().acquire(project_id, ref.db_path)


@router.get("/projects/{project_id}/jobs", response_model=JobQueue, summary="File de travail")
async def read_queue(project_id: int) -> JobQueue:
    return await job_service.queue(await _project_conn(project_id), project_id)


@router.post(
    "/projects/{project_id}/jobs",
    response_model=Job,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Ajouter un travail à la file",
)
async def submit(project_id: int, payload: JobRequest) -> Job:
    """Répond aussitôt. Un refus prévisible (plan non validé) arrive ici, en 409."""
    return await job_service.submit(await _project_conn(project_id), project_id, payload)


@router.put(
    "/projects/{project_id}/jobs/paused",
    response_model=JobQueue,
    summary="Suspendre ou reprendre la file",
)
async def pause(project_id: int, payload: PauseRequest) -> JobQueue:
    conn = await _project_conn(project_id)
    job_service.set_paused(project_id, payload.paused)
    return await job_service.queue(conn, project_id)


@router.post(
    "/projects/{project_id}/jobs/{job_id}/retry",
    response_model=Job,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Relancer un travail interrompu ou en échec",
)
async def retry(project_id: int, job_id: int) -> Job:
    return await job_service.retry(await _project_conn(project_id), project_id, job_id)


@router.delete(
    "/projects/{project_id}/jobs/{job_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Retirer ou arrêter un travail",
)
async def cancel(project_id: int, job_id: int) -> Response:
    await _project_conn(project_id)
    await job_service.cancel(project_id, job_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
