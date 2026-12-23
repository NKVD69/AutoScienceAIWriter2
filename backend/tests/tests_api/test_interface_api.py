"""US-801 — ce que l'interface demande au moteur.

File de travail, versions, nature des affirmations, retrait d'une citation,
validation, contrôle avant livraison. Backend factice, aucun moteur réel.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

import httpx
import pytest
import yaml

from app.core.config import get_settings
from app.db.pool import reset_pool
from app.main import create_app
from app.models.review import CATEGORIES
from app.rag import retriever
from app.services import export_check, job_service, section_service, task_service
from app.services.text_marks import locate
from tests.tests_agents.test_plan_agent import arbre_valide
from tests.tests_agents.test_reviewer_agent import finding, rapport
from tests.tests_api.test_sections_api import (
    CLE_1,
    CLE_2,
    CONTRAT,
    PROJET,
    ServiceEspion,
    brancher_modele,
    projet_pret,
    reponse_cle_inventee,
    reponse_valide,
)

EXTRAIT = "Le propos se developpe ici de maniere argumentee"


@pytest.fixture
async def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(get_settings(), "data_dir", tmp_path)
    monkeypatch.setattr(get_settings(), "frontend_dir", tmp_path / "ui")
    (tmp_path / "ui").mkdir()
    (tmp_path / "ui" / "index.html").write_text("<title>ui</title>", encoding="utf-8")
    task_service.reset_queues()
    await reset_pool()
    monkeypatch.setattr(retriever, "get_embedding_service", ServiceEspion)
    transport = httpx.ASGITransport(app=create_app())
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as c:
        yield c
    await job_service.shutdown()
    await reset_pool()
    task_service.reset_queues()


def relecture(severite: str = "major", verdict: str = "needs_work") -> str:
    constat = finding(excerpt=EXTRAIT, category="style", severity=severite)
    return rapport(verdict=verdict, findings=[constat], scores={c: 80.0 for c in CATEGORIES})


def ralentir(backend, pause: float = 0.02) -> None:
    """Le flux rend la main entre deux fragments, comme un vrai moteur."""
    origine = backend.stream

    async def lent(*args, **kwargs):
        async for fragment in origine(*args, **kwargs):
            await asyncio.sleep(pause)
            yield fragment

    backend.stream = lent


async def demander(client: httpx.AsyncClient, pid: int, node_id: int) -> httpx.Response:
    return await client.post(
        f"/api/v1/projects/{pid}/jobs", json={"kind": "draft", "node_id": node_id}
    )


async def file(client: httpx.AsyncClient, pid: int) -> dict:
    return (await client.get(f"/api/v1/projects/{pid}/jobs")).json()


async def attendre(client: httpx.AsyncClient, pid: int, job_id: int) -> dict:
    for _ in range(400):
        job = next(j for j in (await file(client, pid))["jobs"] if j["id"] == job_id)
        if job["status"] not in ("queued", "running"):
            return job
        await asyncio.sleep(0.02)
    raise AssertionError(f"travail {job_id} jamais terminé")


async def rediger(client, monkeypatch):
    pid, conn, feuille, chunks = await projet_pret(client)
    brancher_modele(monkeypatch, [reponse_valide(chunks[0])])
    await client.post(f"/api/v1/projects/{pid}/sections/{feuille}/draft")
    section_id = (await section_service.versions_of(conn, feuille))[0]
    return pid, conn, feuille, section_id


# --- File de travail ------------------------------------------------------


async def test_submit_answers_before_the_work_is_done(client, monkeypatch) -> None:
    pid, conn, feuille, chunks = await projet_pret(client)
    backend = brancher_modele(monkeypatch, [reponse_valide(chunks[0]), relecture()])
    ralentir(backend)

    r = await client.post(
        f"/api/v1/projects/{pid}/jobs", json={"kind": "draft", "node_id": feuille}
    )
    assert r.status_code == 202
    assert r.json()["status"] in ("queued", "running")
    assert await section_service.versions_of(conn, feuille) == []

    vus = set()
    while (await file(client, pid))["jobs"][0]["status"] in ("queued", "running"):
        vus.add((await file(client, pid))["jobs"][0]["words"])
        await asyncio.sleep(0.01)
    assert max(vus) > 0, "aucun mot compté pendant l'écriture"

    job = await attendre(client, pid, r.json()["id"])
    assert job["status"] == "done", job
    section = (await client.get(f"/api/v1/projects/{pid}/sections/{job['section_id']}")).json()
    assert section["status"] == "REVIEWING", "la file ne valide jamais"
    assert section["quality_score"] is not None, "relue dans la foulée"


async def test_one_generation_at_a_time_and_cancel(client, monkeypatch) -> None:
    pid, _conn, feuille, chunks = await projet_pret(client)
    ralentir(brancher_modele(monkeypatch, [reponse_valide(chunks[0])]), 0.2)
    plan = (await client.get(f"/api/v1/projects/{pid}/plan")).json()
    autre = plan["nodes"][0]["children"][0]["children"][1]["id"]

    url = f"/api/v1/projects/{pid}/jobs"
    a = (await client.post(url, json={"kind": "draft", "node_id": feuille})).json()
    b = (await client.post(url, json={"kind": "draft", "node_id": autre})).json()
    double = await client.post(url, json={"kind": "draft", "node_id": autre})
    assert double.status_code == 409
    await asyncio.sleep(0.05)
    assert [j["status"] for j in (await file(client, pid))["jobs"]] == ["running", "queued"]

    await client.put(f"{url}/paused", json={"paused": True})
    assert (await client.delete(f"{url}/{a['id']}")).status_code == 204
    await asyncio.sleep(0.05)
    etat = await file(client, pid)
    assert etat["paused"] is True
    assert {j["id"]: j["status"] for j in etat["jobs"]} == {
        a["id"]: "cancelled",
        b["id"]: "queued",
    }

    assert (await client.delete(f"{url}/{b['id']}")).status_code == 204
    assert (await client.delete(f"{url}/{b['id']}")).status_code == 404


async def test_cancel_before_the_first_step_frees_the_lane(client, monkeypatch) -> None:
    pid, conn, feuille, chunks = await projet_pret(client)
    brancher_modele(monkeypatch, [reponse_valide(chunks[0])])
    requete = job_service.JobRequest(kind="draft", node_id=feuille, then_review=False)
    premier = await job_service.submit(conn, pid, requete)
    await job_service.cancel(pid, premier.id)
    second = await job_service.submit(conn, pid, requete)
    assert (await attendre(client, pid, second.id))["status"] == "done"


async def test_failure_is_explained_and_can_be_retried(client, monkeypatch) -> None:
    pid, _conn, feuille, chunks = await projet_pret(client)
    brancher_modele(monkeypatch, [reponse_cle_inventee(chunks[0])])
    url = f"/api/v1/projects/{pid}/jobs"
    a = (await client.post(url, json={"kind": "draft", "node_id": feuille})).json()
    echec = await attendre(client, pid, a["id"])
    assert echec["status"] == "failed"
    assert "src9_2020_inventee" in echec["error"]

    brancher_modele(monkeypatch, [reponse_valide(chunks[0]), relecture()])
    b = (await client.post(f"{url}/{a['id']}/retry")).json()
    assert (await attendre(client, pid, b["id"]))["status"] == "done"


async def test_a_stopped_service_leaves_an_interrupted_job(client, monkeypatch) -> None:
    pid, _conn, feuille, chunks = await projet_pret(client)
    ralentir(brancher_modele(monkeypatch, [reponse_valide(chunks[0])]), 0.2)
    await client.post(f"/api/v1/projects/{pid}/jobs", json={"kind": "draft", "node_id": feuille})
    await asyncio.sleep(0.05)
    await job_service.shutdown()
    await reset_pool()
    assert [j["status"] for j in (await file(client, pid))["jobs"]] == ["interrupted"]


async def test_draft_is_refused_at_submission_without_a_validated_plan(client) -> None:
    pid, _conn, feuille, _ = await projet_pret(client, valide=False)
    r = await client.post(
        f"/api/v1/projects/{pid}/jobs", json={"kind": "draft", "node_id": feuille}
    )
    assert r.status_code == 409
    assert r.json()["required_state"] == "VALIDATED"
    assert (await file(client, pid))["jobs"] == []


async def test_rewrite_carries_findings_and_instructions(client, monkeypatch) -> None:
    pid, _conn, feuille, sid = await rediger(client, monkeypatch)
    brancher_modele(monkeypatch, [relecture()])
    await client.post(f"/api/v1/projects/{pid}/sections/{sid}/review")
    chunk = (await client.get(f"/api/v1/projects/{pid}/sections/{sid}")).json()["citations"][0]
    backend = brancher_modele(monkeypatch, [reponse_valide(chunk["chunk_id"])])
    r = await client.post(
        f"/api/v1/projects/{pid}/jobs",
        json={
            "kind": "draft",
            "node_id": feuille,
            "use_findings": True,
            "instructions": "Insister sur la methode.",
            "then_review": False,
        },
    )
    assert (await attendre(client, pid, r.json()["id"]))["status"] == "done"
    assert EXTRAIT in backend.users[0]
    assert "Insister sur la methode." in backend.users[0]


# --- Plusieurs projets ----------------------------------------------------


async def test_a_second_project_works_like_the_first(client, monkeypatch) -> None:
    """Chaque fichier numérotait son projet 1 : le deuxième violait toutes ses
    clés étrangères, et rien ne pouvait y être rédigé."""
    await client.post("/api/v1/projects", json={**PROJET, "name": "Premier"})
    pid, _conn, feuille, chunks = await projet_pret(client)
    assert pid == 2
    brancher_modele(monkeypatch, [reponse_valide(chunks[0]), relecture()])
    r = await client.post(
        f"/api/v1/projects/{pid}/jobs", json={"kind": "draft", "node_id": feuille}
    )
    assert r.status_code == 202, r.text
    assert (await attendre(client, pid, r.json()["id"]))["status"] == "done"
    audit = (await client.post(f"/api/v1/projects/{pid}/audit/verify")).json()
    assert audit["status"] == "VALIDE"


async def test_a_project_numbered_1_is_realigned_when_opened(client) -> None:
    await client.post("/api/v1/projects", json={**PROJET, "name": "Premier"})
    pid, conn, _feuille, _ = await projet_pret(client)
    # État laissé par une version antérieure.
    await conn.execute("PRAGMA foreign_keys=OFF")
    await conn.execute("UPDATE project SET id = 1")
    for table in ("source_document", "plan", "model_config"):
        await conn.execute(f"UPDATE {table} SET project_id = 1")
    await conn.commit()
    await reset_pool()

    assert (await client.get(f"/api/v1/projects/{pid}/plan")).status_code == 200
    from app.db.pool import get_pool

    conn = get_pool()._connections[pid]
    async with conn.execute("PRAGMA foreign_key_check") as cur:
        assert await cur.fetchall() == []
    async with conn.execute("PRAGMA foreign_keys") as cur:
        assert (await cur.fetchone())[0] == 1


async def test_a_deleted_project_never_lends_its_number(client) -> None:
    pid = (await client.post("/api/v1/projects", json=PROJET)).json()["id"]
    get_settings().exports_dir(pid).mkdir(parents=True)
    await client.delete(f"/api/v1/projects/{pid}")
    assert (await client.post("/api/v1/projects", json=PROJET)).json()["id"] == pid + 1


# --- Versions et citations ------------------------------------------------


async def test_a_manual_edit_keeps_the_previous_text(client, monkeypatch) -> None:
    pid, _conn, feuille, sid = await rediger(client, monkeypatch)
    url = f"/api/v1/projects/{pid}/sections"
    avant = (await client.get(f"{url}/{sid}")).json()
    apres = (await client.put(f"{url}/{sid}", json={"content_qmd": "Mon texte."})).json()
    assert (apres["id"], apres["version"], apres["origin"]) == (sid, 2, "manual")

    versions = (await client.get(f"{url}/{feuille}/versions")).json()
    assert [(v["version"], v["origin"]) for v in versions] == [(2, "manual"), (1, "generated")]
    ancienne = (await client.get(f"{url}/{versions[1]['id']}")).json()
    assert ancienne["content_qmd"] == avant["content_qmd"]
    assert all(c["verified"] for c in ancienne["citations"])

    # Enregistrer sans rien changer ne crée pas de version.
    await client.put(f"{url}/{sid}", json={"content_qmd": "Mon texte."})
    assert len((await client.get(f"{url}/{feuille}/versions")).json()) == 2

    reprise = (await client.post(f"{url}/{versions[1]['id']}/restore")).json()
    assert (reprise["version"], reprise["origin"]) == (3, "restored")
    assert reprise["content_qmd"] == avant["content_qmd"]
    assert all(c["verified"] for c in reprise["citations"])


async def test_validation_is_lost_when_the_text_changes(client, monkeypatch) -> None:
    pid, _conn, feuille, sid = await rediger(client, monkeypatch)
    url = f"/api/v1/projects/{pid}/sections"
    r = await client.post(f"{url}/{sid}/validate")
    assert (r.status_code, r.json()["status"]) == (200, "VALIDATED")
    plan = (await client.get(f"/api/v1/projects/{pid}/plan")).json()
    noeud = plan["nodes"][0]["children"][0]["children"][0]
    assert (noeud["section_id"], noeud["section_status"]) == (sid, "VALIDATED")

    texte = r.json()["content_qmd"] + " Une phrase de plus."
    r = await client.put(f"{url}/{sid}", json={"content_qmd": texte})
    assert (r.json()["status"], r.json()["validated_at"]) == ("REVIEWING", None)

    ancienne = (await client.get(f"{url}/{feuille}/versions")).json()[1]["id"]
    r = await client.post(f"{url}/{ancienne}/validate")
    assert (r.status_code, r.json()["current_state"]) == (409, "superseded")


async def test_withdrawing_a_citation_unblocks_and_putting_it_back_blocks(
    client, monkeypatch
) -> None:
    pid, _conn, _feuille, sid = await rediger(client, monkeypatch)
    url = f"/api/v1/projects/{pid}/sections/{sid}"
    citation = (await client.get(url)).json()["citations"][0]
    retrait = f"{url}/citations/{citation['id']}/withdraw"
    assert (await client.post(retrait)).status_code == 409, "la clé est encore dans le texte"

    await client.put(url, json={"content_qmd": "Texte sans reference."})
    assert (await client.post(f"{url}/validate")).status_code == 409
    r = await client.post(retrait)
    assert r.status_code == 200
    assert r.json()["citations"][0]["withdrawn_at"]
    assert (await client.post(f"{url}/validate")).status_code == 409, "l'autre reste à régler"
    autre = r.json()["citations"][1]["id"]
    assert (await client.post(f"{url}/citations/{autre}/withdraw")).status_code == 200
    assert (await client.post(f"{url}/validate")).status_code == 200

    await client.put(url, json={"content_qmd": f"Texte [@{CLE_1}]."})
    r = (await client.get(url)).json()["citations"][0]
    assert (r["verified"], r["withdrawn_at"]) == (False, None)
    assert (await client.post(f"{url}/validate")).status_code == 409


async def test_a_key_typed_by_hand_cannot_be_validated(client, monkeypatch) -> None:
    pid, _conn, _feuille, sid = await rediger(client, monkeypatch)
    url = f"/api/v1/projects/{pid}/sections/{sid}"
    texte = (await client.get(url)).json()["content_qmd"] + " Et ceci [@inconnue2020]."
    await client.put(url, json={"content_qmd": texte})
    r = await client.post(f"{url}/validate")
    assert r.status_code == 409
    assert "inconnue2020" in r.json()["message"]


# --- Affirmations ---------------------------------------------------------


async def test_claims_carry_their_kind_and_extract(client, monkeypatch) -> None:
    pid, _conn, _feuille, sid = await rediger(client, monkeypatch)
    claims = (await client.get(f"/api/v1/projects/{pid}/sections/{sid}/claims")).json()
    assert [c["kind"] for c in claims] == ["sourced", "limitation"]
    source = claims[0]["sources"][0]
    assert source["excerpt"].startswith("La filtration glomerulaire")
    assert (source["page_start"], source["year"]) == (1, 2021)
    # Aucune des deux phrases n'est mot pour mot dans le texte : pas de soulignement.
    assert claims[1]["start"] is None


def test_locate_ignores_citations_and_emphasis_only() -> None:
    texte = "Avant 😀. La **filtration** decroit [@a_2020] apres\nexposition [@b_2021]. Suite."
    (trouve, absent) = locate(
        texte, ["La filtration decroit apres exposition.", "La filtration diminue."]
    )
    assert absent is None
    utf16 = texte.encode("utf-16-le")
    passage = utf16[trouve[0] * 2 : trouve[1] * 2].decode("utf-16-le")
    assert passage == "La **filtration** decroit [@a_2020] apres\nexposition [@b_2021]."


def test_locate_never_reuses_a_passage_nor_cuts_a_word() -> None:
    assert locate("Oui. Oui.", ["Oui.", "Oui.", "Oui."]) == [(0, 4), (5, 9), None]
    assert locate("La filtration.", ["La filtra"]) == [None]


# --- Sources --------------------------------------------------------------


async def test_source_card_can_be_corrected_and_its_file_opened(client) -> None:
    pid = (await client.post("/api/v1/projects", json=PROJET)).json()["id"]
    url = f"/api/v1/projects/{pid}/sources"
    sid = (await client.post(url, files={"file": ("a.txt", b"texte", "text/plain")})).json()["id"]
    r = await client.patch(f"{url}/{sid}", json={"kind": "preprint", "year": 2026, "doi": None})
    assert r.status_code == 200, r.text
    assert (r.json()["is_preprint"], r.json()["year"]) == (True, 2026)
    assert (await client.patch(f"{url}/{sid}", json={"title": None})).status_code == 422
    assert (await client.patch(f"{url}/99", json={"year": 2020})).status_code == 404

    fichier = await client.get(f"{url}/{sid}/file")
    assert fichier.content == b"texte"
    assert fichier.headers["content-disposition"].startswith("attachment")


async def test_a_source_path_outside_the_project_is_not_served(client, tmp_path) -> None:
    pid, conn, _, _ = await projet_pret(client)
    secret = tmp_path / "secret.pdf"
    secret.write_text("secret", encoding="utf-8")
    await conn.execute("UPDATE source_document SET file_path = ? WHERE id = 1", (str(secret),))
    await conn.commit()
    assert (await client.get(f"/api/v1/projects/{pid}/sources/1/file")).status_code == 404


# --- Livraison ------------------------------------------------------------


@pytest.fixture
def quarto_present(monkeypatch: pytest.MonkeyPatch) -> None:
    async def version() -> str:
        return "1.5.0"

    monkeypatch.setattr(export_check.quarto, "quarto_version", version)


async def test_check_lists_what_blocks_a_final_version(client, monkeypatch, quarto_present) -> None:
    pid, _conn, _feuille, sid = await rediger(client, monkeypatch)
    url = f"/api/v1/projects/{pid}"
    bilan = (await client.get(f"{url}/export/check")).json()
    genres = {i["kind"] for i in bilan["issues"]}
    assert (bilan["preview_ready"], bilan["final_ready"]) == (True, False)
    assert genres == {"missing_section", "unvalidated_section"}

    await client.put(f"{url}/sections/{sid}", json={"content_qmd": f"Texte [@{CLE_2}x]."})
    bilan = (await client.get(f"{url}/export/check")).json()
    genres = {i["kind"] for i in bilan["issues"]}
    assert bilan["preview_ready"] is False
    assert {"unverified_citation", "unknown_key"} <= genres

    for route, corps in (
        ("export", {"formats": ["html"], "final": True}),
        ("jobs", {"kind": "export", "export": {"formats": ["html"], "final": True}}),
    ):
        r = await client.post(f"{url}/{route}", json=corps)
        assert (r.status_code, r.json()["code"]) == (409, "FINAL_NOT_READY")


async def test_past_exports_serve_only_declared_files(client) -> None:
    pid = (await client.post("/api/v1/projects", json=PROJET)).json()["id"]
    dossier = get_settings().exports_dir(pid) / "20261223T101500Z"
    dossier.mkdir(parents=True)
    (dossier / "document.pdf").write_bytes(b"%PDF")
    (dossier / "document.qmd").write_text("prive", encoding="utf-8")
    rapport_json = {
        "project_id": pid,
        "directory": str(dossier),
        "started_at": "2026-12-23T10:15:00+00:00",
        "formats": ["pdf"],
        "template": "default",
        "include_ai_declaration": True,
        "sections_included": [],
        "sections_missing": [{"node_id": 1, "title": "x"}],
        "bibliography_entries": 0,
        "preprint_entries": 0,
        "outputs": ["document.pdf"],
        "status": "PARTIEL",
    }
    (dossier / "rapport.json").write_text(json.dumps(rapport_json), encoding="utf-8")

    url = f"/api/v1/projects/{pid}/exports"
    (livraison,) = (await client.get(url)).json()
    assert (livraison["files"], livraison["sections_missing"]) == (["document.pdf"], 1)
    assert str(dossier) not in json.dumps(livraison)
    assert (await client.get(f"{url}/{livraison['name']}/document.pdf")).content == b"%PDF"
    assert (await client.get(f"{url}/{livraison['name']}/document.qmd")).status_code == 404
    assert (await client.get(f"{url}/..%2F1/document.pdf")).status_code == 404


# --- Interface et contrat -------------------------------------------------


async def test_the_interface_is_served_beside_the_api(client) -> None:
    for adresse in ("/", "/projets/3/manuscrit"):
        assert "<title>ui</title>" in (await client.get(adresse)).text
    r = await client.get("/api/v1/inconnue")
    assert (r.status_code, r.json()["code"]) == (404, "NOT_FOUND")


async def test_layout_is_kept_per_project(client) -> None:
    pid = (await client.post("/api/v1/projects", json=PROJET)).json()["id"]
    url = f"/api/v1/projects/{pid}/layout"
    assert (await client.get(url)).json() == {"layout": None}
    await client.put(url, json={"layout": {"grid": 1}})
    await reset_pool()
    assert (await client.get(url)).json() == {"layout": {"grid": 1}}


def test_every_route_is_in_the_contract() -> None:
    """Le contrat est normatif : une route qu'il ignore est un défaut du code."""
    import re

    contrat = yaml.safe_load(CONTRAT.read_text(encoding="utf-8"))["paths"]
    anonyme = lambda chemin: re.sub(r"\{[^}]*\}", "{}", chemin)  # noqa: E731
    declares = {(anonyme(chemin), verbe) for chemin, ops in contrat.items() for verbe in ops}
    prefixe = get_settings().api_prefix
    # Écarts antérieurs à US-801, laissés tels quels.
    connus = {
        ("/projects/{}/sections/{}/reviews", "get"),
        ("/projects/{}/sections/{}/review", "get"),
    }
    exposes = {
        (anonyme(chemin.removeprefix(prefixe)), verbe)
        for chemin, ops in create_app().openapi()["paths"].items()
        for verbe in ops
    }
    assert exposes - declares - connus == set()


async def test_rejected_plan_is_retried_with_the_reason(client, monkeypatch) -> None:
    """Hors budget au premier essai : le motif revient au modèle, sans l'auteur."""
    pid, *_ = await projet_pret(client)
    trop_long, conforme = (json.dumps(arbre_valide(mots)) for mots in (5000, 1000))
    backend = brancher_modele(monkeypatch, [trop_long, conforme])

    r = await client.post(f"/api/v1/projects/{pid}/jobs", json={"kind": "plan"})
    assert (await attendre(client, pid, r.json()["id"]))["status"] == "done"
    assert "Budget de mots" in backend.users[1]


async def test_plan_always_rejected_says_why(client, monkeypatch) -> None:
    pid, *_ = await projet_pret(client)
    brancher_modele(monkeypatch, [json.dumps(arbre_valide(5000))])

    r = await client.post(f"/api/v1/projects/{pid}/jobs", json={"kind": "plan"})
    job = await attendre(client, pid, r.json()["id"])
    assert job["status"] == "failed"
    assert "Budget de mots" in job["error"]


async def test_unknown_address_is_an_error_even_with_the_interface(client) -> None:
    for adresse in ("/adresse-inconnue", "/../pyproject.toml", "/..%2Fpyproject.toml"):
        assert (await client.get(adresse)).status_code == 404
