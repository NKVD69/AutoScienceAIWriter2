"""File de travail — les opérations longues sans attendre leur fin (US-801).

Les endpoints historiques répondent quand le travail est fini : une section
occupait la requête un quart d'heure, et fermer la page la faisait perdre de
vue. Ici la demande est contrôlée, inscrite, et rendue aussitôt.

**Trois couloirs, un travail à la fois dans chacun.** Le modèle ne sert qu'une
génération (ADR-016) : plan, rédaction et relecture partagent un couloir.
L'indexation a le sien, l'arbitre de calcul la faisant céder entre deux lots.
L'export aussi : Quarto n'utilise pas le modèle.

**L'inscription est persistée, l'exécution ne l'est pas.** La description du
travail vit dans `task.payload_json`. Après un arrêt du service, un travail
inscrit et non terminé se lit « interrompu » : il se relance d'un geste, jamais
tout seul.

**La file ne franchit aucune porte humaine.** Elle rédige et relit ; valider
reste un appel explicite de l'auteur.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Awaitable, Callable
from contextlib import suppress
from datetime import UTC, datetime

import aiosqlite

from app.core.errors import AppError, ConflictError, NotFoundError, ValidationFailedError
from app.core.logging import get_logger
from app.db.pool import get_pool
from app.db.session import transaction
from app.models.job import ACTIVE, Job, JobKind, JobQueue, JobRequest, JobStatus
from app.models.plan import PlanStatus
from app.models.review import CORRECTABLE
from app.models.source import TaskState
from app.services import (
    export_service,
    ingestion_service,
    plan_service,
    project_service,
    review_service,
    section_service,
    task_service,
)

logger = get_logger(__name__)

HISTORY = 40

LANES: dict[JobKind, str] = {
    JobKind.PLAN: "model",
    JobKind.DRAFT: "model",
    JobKind.REVIEW: "model",
    JobKind.INGEST: "ingest",
    JobKind.EXPORT: "export",
}
STATES: dict[JobKind, TaskState] = {
    JobKind.PLAN: TaskState.PLAN_DRAFTING,
    JobKind.DRAFT: TaskState.SECTION_DRAFTING,
    JobKind.REVIEW: TaskState.SECTION_REVIEWING,
    JobKind.INGEST: TaskState.SOURCES_INGESTING,
    JobKind.EXPORT: TaskState.EXPORTING,
}


class _Entry:
    """Un travail vivant : sa description, sa connexion, sa tâche asyncio."""

    def __init__(self, job: Job, conn: aiosqlite.Connection) -> None:
        self.job = job
        self.conn = conn
        self.runner: asyncio.Task[None] | None = None


_entries: dict[tuple[int, int], _Entry] = {}  # inscrits et en cours, dans l'ordre
_running: dict[str, _Entry] = {}  # couloir -> travail en cours
_paused: set[int] = set()
_submit_lock = asyncio.Lock()


def _now() -> str:
    return datetime.now(UTC).isoformat()


# --- Persistance ----------------------------------------------------------


async def _persist(entry: _Entry) -> None:
    """Range la description du travail à côté de l'état de la tâche."""
    async with transaction(entry.conn) as conn:
        await conn.execute(
            "UPDATE task SET payload_json = json_set(COALESCE(payload_json, '{}'), '$.job',"
            " json(?)), updated_at = ? WHERE id = ?",
            (entry.job.model_dump_json(), _now(), entry.job.id),
        )


async def _history(conn: aiosqlite.Connection, project_id: int) -> list[Job]:
    async with conn.execute(
        "SELECT json_extract(payload_json, '$.job'), id FROM task WHERE project_id = ?"
        " AND json_extract(payload_json, '$.job') IS NOT NULL ORDER BY id DESC LIMIT ?",
        (project_id, HISTORY),
    ) as cur:
        lignes = await cur.fetchall()
    travaux = []
    for charge, task_id in lignes:
        if (project_id, int(task_id)) in _entries:
            continue
        job = Job.model_validate(json.loads(charge))
        if job.status in ACTIVE:
            job = job.model_copy(update={"status": JobStatus.INTERRUPTED, "step": None})
        travaux.append(job)
    return travaux


async def queue(conn: aiosqlite.Connection, project_id: int) -> JobQueue:
    """Travaux actifs dans l'ordre de passage, puis les derniers terminés."""
    vivants = [e.job for (pid, _), e in _entries.items() if pid == project_id]
    vivants.sort(key=lambda j: j.status is not JobStatus.RUNNING)
    en_cours = _running.get("model")
    return JobQueue(
        paused=project_id in _paused,
        jobs=vivants + await _history(conn, project_id),
        busy_elsewhere=en_cours is not None and en_cours.job.project_id != project_id,
    )


# --- Inscription ----------------------------------------------------------


async def _describe(
    conn: aiosqlite.Connection, project_id: int, requete: JobRequest
) -> tuple[str, int | None, int | None]:
    """Contrôle la demande AVANT de l'inscrire. Rend (libellé, nœud, mots visés).

    Ce qui peut être refusé tout de suite l'est ici : l'apprendre après une
    heure de file ne servirait à rien.
    """
    if requete.kind is JobKind.DRAFT:
        plan = await plan_service.assert_writable(conn, project_id)
        noeud = section_service.find_node(plan, int(requete.node_id or 0))
        return noeud.title, noeud.id, noeud.target_words
    if requete.kind is JobKind.REVIEW:
        section = await section_service.get(conn, int(requete.section_id or 0))
        if section.plan_node_id is None:
            raise ConflictError(
                "Cette section n'est plus rattachée au plan.",
                current_state="ORPHANED",
                required_state="attached",
            )
        plan = await plan_service._require_plan(conn, project_id)
        noeud = section_service.find_node(plan, section.plan_node_id)
        return noeud.title, noeud.id, None
    if requete.kind is JobKind.INGEST:
        if not await ingestion_service.approved_pending(conn):
            raise ConflictError(
                "Aucune source approuvée à indexer.",
                current_state="no_approved_source",
                required_state="approved_source",
            )
        return "Indexation des sources", None, None
    if requete.kind is JobKind.EXPORT:
        assert requete.export is not None
        if requete.export.final:
            from app.services import export_check

            await export_check.assert_final(conn, project_id)
        return "Version finale" if requete.export.final else "Aperçu", None, None
    return "Plan du mémoire", None, None


def _doublon(project_id: int, requete: JobRequest, node_id: int | None) -> Job | None:
    for (pid, _), entry in _entries.items():
        if pid != project_id or entry.job.request.kind is not requete.kind:
            continue
        if entry.job.node_id == node_id:
            return entry.job
    return None


async def submit(conn: aiosqlite.Connection, project_id: int, requete: JobRequest) -> Job:
    async with _submit_lock:
        libelle, node_id, mots = await _describe(conn, project_id, requete)
        existant = _doublon(project_id, requete, node_id)
        if existant is not None:
            raise ConflictError(
                f"« {existant.label} » est déjà dans la file.",
                current_state=str(existant.status),
                required_state="not_queued",
            )
        tache = await task_service.create(
            conn, project_id, STATES[requete.kind], agent=str(requete.kind)
        )
        job = Job(
            id=tache.id,
            project_id=project_id,
            status=JobStatus.QUEUED,
            request=requete,
            label=libelle,
            node_id=node_id,
            target_words=mots,
            created_at=tache.created_at,
        )
        entry = _Entry(job, conn)
        await _persist(entry)
        # La connexion reste ouverte tant que le travail est inscrit.
        get_pool().pin(project_id)
        _entries[(project_id, job.id)] = entry
    _advance()
    return job


async def retry(conn: aiosqlite.Connection, project_id: int, job_id: int) -> Job:
    """Relance un travail interrompu, arrêté ou en échec, comme un nouveau."""
    ancien = next((j for j in await _history(conn, project_id) if j.id == job_id), None)
    if ancien is None:
        raise NotFoundError(f"Travail {job_id} inconnu ou encore actif.", job_id=job_id)
    return await submit(conn, project_id, ancien.request)


def set_paused(project_id: int, paused: bool) -> None:
    """Suspendre n'interrompt pas le travail en cours : il retient les suivants."""
    if paused:
        _paused.add(project_id)
    else:
        _paused.discard(project_id)
        _advance()


async def cancel(project_id: int, job_id: int) -> None:
    entry = _entries.get((project_id, job_id))
    if entry is None:
        raise NotFoundError(f"Travail {job_id} inconnu ou déjà terminé.", job_id=job_id)
    if entry.runner is not None:
        entry.runner.cancel()
        await asyncio.wait({entry.runner})
        if (project_id, job_id) not in _entries:
            return
        # Annulé avant son premier pas : son corps n'a pas tourné, rien n'a été
        # rendu. Le couloir resterait occupé pour toujours.
        _running.pop(LANES[entry.job.request.kind], None)
    await _finish(entry, JobStatus.CANCELLED)
    _advance()


async def cancel_project(project_id: int) -> None:
    """Arrête tout le travail d'un projet, avant de le déplacer en corbeille."""
    for pid, job_id in list(_entries):
        if pid == project_id:
            with suppress(NotFoundError):
                await cancel(pid, job_id)
    _paused.discard(project_id)


async def shutdown() -> None:
    """Arrêt du service. Les travaux restent inscrits, donc « interrompus »."""
    coureurs = [e.runner for e in _entries.values() if e.runner is not None]
    projets = [pid for pid, _ in _entries]
    _entries.clear()
    _running.clear()
    _paused.clear()
    for coureur in coureurs:
        coureur.cancel()
    if coureurs:
        await asyncio.wait(coureurs, timeout=10)
    for pid in projets:
        get_pool().unpin(pid)


# --- Exécution ------------------------------------------------------------


def _advance() -> None:
    """Démarre le prochain travail de chaque couloir libre."""
    for entry in list(_entries.values()):
        couloir = LANES[entry.job.request.kind]
        retenu = couloir == "model" and entry.job.project_id in _paused
        if couloir in _running or entry.runner is not None or retenu:
            continue
        _running[couloir] = entry
        entry.job.status = JobStatus.RUNNING
        entry.job.started_at = _now()
        entry.runner = asyncio.create_task(_run(entry))


async def _finish(entry: _Entry, status: JobStatus, error: str | None = None) -> None:
    job = entry.job
    job.status = status
    job.finished_at = _now()
    job.step = None
    job.error = error
    try:
        if status is not JobStatus.DONE:
            await task_service.update(
                entry.conn,
                job.id,
                state=TaskState.ERROR_STATE,
                last_error=error or "Arrêté par l'auteur.",
            )
        await _persist(entry)
    finally:
        if _entries.pop((job.project_id, job.id), None) is not None:
            get_pool().unpin(job.project_id)
        task_service.forget(job.id)


async def _run(entry: _Entry) -> None:
    job = entry.job
    couloir = LANES[job.request.kind]
    # Les identifiants de tâche sont propres à chaque projet, la file
    # d'événements non : repartir d'une file vide évite de compter les mots
    # d'un autre.
    task_service.forget(job.id)
    ecoute = asyncio.create_task(_listen(job))
    try:
        await _persist(entry)
        await WORK[job.request.kind](entry)
        await _finish(entry, JobStatus.DONE)
    except asyncio.CancelledError:
        if (job.project_id, job.id) in _entries:
            await _finish(entry, JobStatus.CANCELLED)
    except AppError as exc:
        logger.warning("Travail %s en échec : %s", job.id, exc.message)
        await _finish(entry, JobStatus.FAILED, exc.message)
    except Exception:
        # Le détail va au journal : il n'apprendrait rien à l'auteur.
        logger.exception("Travail %s interrompu par une erreur imprévue", job.id)
        await _finish(
            entry, JobStatus.FAILED, "Erreur imprévue. Le détail figure dans le journal du service."
        )
    finally:
        ecoute.cancel()
        if _running.get(couloir) is entry:
            del _running[couloir]
            _advance()


async def _listen(job: Job) -> None:
    """Suit les événements de la tâche : mots écrits, essais, progression."""
    file = task_service.queue_for(job.id)
    reste = ""
    while True:
        evenement = await file.get()
        if evenement.type == "token":
            # Le flux est le JSON du modèle : le compte est un ordre de grandeur.
            morceaux = (reste + str(evenement.payload.get("text", ""))).split(" ")
            reste = morceaux.pop()
            job.words += sum(1 for m in morceaux if m)
        elif evenement.type == "guardrail":
            job.attempt = int(evenement.payload.get("essai", 0)) + 1
            job.words, reste = 0, ""
        elif evenement.type == "progress":
            job.progress = float(evenement.payload.get("progress", 0.0))


async def _manager():
    from app.llm.manager import build_manager

    manager = build_manager()
    await manager.startup()
    return manager


async def _work_plan(entry: _Entry) -> None:
    from app.agents.breaker import MAX_GUARDRAIL_RETRIES
    from app.agents.plan_agent import generate_plan
    from app.api.v1.plan import _approved_sources

    job, conn = entry.job, entry.conn
    job.step = "writing"
    projet = await project_service.get(job.project_id)
    manager, sources = await _manager(), await _approved_sources(conn)
    # Un plan mal structuré ou hors budget est courant au premier essai : le
    # motif du rejet est rendu au modèle, comme pour une section (US-202).
    motif: str | None = None
    for _ in range(MAX_GUARDRAIL_RETRIES):
        try:
            arbre = await generate_plan(
                manager=manager,
                project=projet,
                approved_sources=sources,
                user_problematique=job.request.problematique,
                target_words=projet.target_words or 60_000,
                correction=motif,
            )
            break
        except ValueError as exc:
            motif = str(exc)
    else:
        raise ValidationFailedError(
            f"La machine n'a pas produit de plan utilisable en {MAX_GUARDRAIL_RETRIES} essais. "
            f"Dernier motif : {motif}"
        )
    await plan_service.save_tree(conn, job.project_id, arbre, PlanStatus.REVIEW)
    await task_service.update(conn, job.id, state=TaskState.PLAN_REVIEW, progress=1.0)


async def _correction(conn: aiosqlite.Connection, requete: JobRequest) -> str | None:
    """Consigne de réécriture : les remarques de la relecture, puis celles de l'auteur."""
    parties = []
    if requete.use_findings:
        versions = await section_service.versions_of(conn, int(requete.node_id or 0))
        if versions:
            with suppress(NotFoundError):
                rapport = await review_service.last_report(conn, versions[0])
                constats = [f for f in rapport.findings if f.severity in CORRECTABLE]
                if constats:
                    parties.append(review_service.format_corrections(constats))
    if requete.instructions:
        parties.append(f"Consigne de l'auteur : {requete.instructions}")
    return "\n\n".join(parties) or None


async def _work_draft(entry: _Entry) -> None:
    job, conn = entry.job, entry.conn
    job.step = "writing"
    manager = await _manager()
    section = await section_service.draft_section(
        conn,
        job.project_id,
        int(job.node_id or 0),
        manager,
        task_id=job.id,
        correction=await _correction(conn, job.request),
    )
    job.section_id = section.id
    if job.request.then_review:
        job.step = "reviewing"
        try:
            await review_service.run_review(
                conn, job.project_id, section.id, manager, task_id=job.id
            )
        except AppError as exc:
            # Le texte est écrit et enregistré : l'échec de sa relecture ne
            # doit pas le faire passer pour perdu.
            job.warning = f"Section rédigée, mais non relue : {exc.message}"


async def _work_review(entry: _Entry) -> None:
    job = entry.job
    job.step = "reviewing"
    job.section_id = int(job.request.section_id or 0)
    await review_service.run_review(
        entry.conn, job.project_id, job.section_id, await _manager(), task_id=job.id
    )


async def _work_ingest(entry: _Entry) -> None:
    job, conn = entry.job, entry.conn
    job.step = "indexing"
    tache = await task_service.get(conn, job.id)
    assert tache is not None
    bilan = await ingestion_service.ingest_project(conn, job.project_id, tache)
    job.warning = bilan.last_error


async def _work_export(entry: _Entry) -> None:
    job, conn = entry.job, entry.conn
    job.step = "compiling"
    assert job.request.export is not None
    rapport = await export_service.run_export(conn, job.project_id, job.request.export)
    job.export_name = rapport.directory.replace("\\", "/").rsplit("/", 1)[-1]
    if rapport.status == "ECHEC":
        raise ExportFailedError(
            rapport.error
            or rapport.latex_error
            or "Quarto n'a produit aucun fichier. Pour un PDF, vérifiez que LaTeX est "
            "installé (commande : quarto install tinytex)."
        )
    await task_service.update(conn, job.id, state=TaskState.EXPORTED, progress=1.0)


class ExportFailedError(AppError):
    code = "EXPORT_FAILED"
    status_code = 422


WORK: dict[JobKind, Callable[[_Entry], Awaitable[None]]] = {
    JobKind.PLAN: _work_plan,
    JobKind.DRAFT: _work_draft,
    JobKind.REVIEW: _work_review,
    JobKind.INGEST: _work_ingest,
    JobKind.EXPORT: _work_export,
}
