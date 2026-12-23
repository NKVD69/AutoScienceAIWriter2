"""Affirmations d'une section : persistance et repérage dans le texte — US-UI-003.

Le rédacteur qualifie chaque affirmation (sourcée, synthèse, hypothèse, limite)
et les garde-fous l'acceptent sur cette base. Cette qualification était ensuite
réduite à deux compteurs : l'auteur ne pouvait plus la relire.

**Le repérage est exact ou il n'est pas.** Le modèle rend les affirmations à
côté du texte, sans les clés de citation ni la mise en forme. On compare donc
les deux une fois ces marques retirées, et rien d'autre : aucune ressemblance
approchée. Souligner la mauvaise phrase attribuerait à une source ce qu'elle ne
dit pas. Une affirmation introuvable reste listée, sans position.
"""

from __future__ import annotations

import json
import re

import aiosqlite
from pydantic import BaseModel

from app.models.section import Claim, ClaimKind
from app.services.text_marks import locate

EXCERPT_MAX = 1200


class ClaimSource(BaseModel):
    """L'extrait qui établit une affirmation, et la source d'où il vient."""

    source_id: int
    title: str
    authors: str | None = None
    year: int | None = None
    is_preprint: bool = False
    chunk_id: int
    excerpt: str
    page_start: int | None = None
    page_end: int | None = None


class ClaimOut(BaseModel):
    id: int
    ordinal: int
    text: str
    kind: ClaimKind
    citation_keys: list[str] = []
    # Position dans `content_qmd`, en unités UTF-16 : l'indexation de
    # JavaScript. Nulles si l'affirmation n'y figure pas telle quelle.
    start: int | None = None
    end: int | None = None
    sources: list[ClaimSource] = []


async def save(conn: aiosqlite.Connection, section_id: int, claims: list[Claim]) -> None:
    """Écrit les affirmations. Appelé DANS la transaction de la section."""
    await conn.executemany(
        "INSERT INTO claim (draft_section_id, ordinal, text, kind, keys_json, chunk_ids_json)"
        " VALUES (?, ?, ?, ?, ?, ?)",
        [
            (
                section_id,
                rang,
                claim.text,
                claim.kind,
                json.dumps(claim.citation_keys),
                json.dumps(claim.chunk_ids),
            )
            for rang, claim in enumerate(claims)
        ],
    )


async def copy(conn: aiosqlite.Connection, depuis: int, vers: int) -> None:
    """Recopie les affirmations d'une version vers une autre, dans la transaction."""
    await conn.execute(
        "INSERT INTO claim (draft_section_id, ordinal, text, kind, keys_json, chunk_ids_json)"
        " SELECT ?, ordinal, text, kind, keys_json, chunk_ids_json FROM claim"
        " WHERE draft_section_id = ?",
        (vers, depuis),
    )


async def _sources(conn: aiosqlite.Connection, chunk_ids: set[int]) -> dict[int, ClaimSource]:
    if not chunk_ids:
        return {}
    marques = ",".join("?" * len(chunk_ids))
    async with conn.execute(
        # `marques` ne contient que des points d'interrogation.
        "SELECT c.id, c.text, c.page_start, c.page_end, s.id, s.title, s.authors, s.year,"
        f" s.is_preprint FROM chunk c JOIN source_document s ON s.id = c.source_id"
        f" WHERE c.id IN ({marques})",
        sorted(chunk_ids),
    ) as cur:
        return {
            int(r[0]): ClaimSource(
                chunk_id=int(r[0]),
                excerpt=re.sub(r"\s+", " ", str(r[1])).strip()[:EXCERPT_MAX],
                page_start=r[2],
                page_end=r[3],
                source_id=int(r[4]),
                title=str(r[5]),
                authors=r[6],
                year=r[7],
                is_preprint=bool(r[8]),
            )
            for r in await cur.fetchall()
        }


async def for_section(
    conn: aiosqlite.Connection, section_id: int, content_qmd: str
) -> list[ClaimOut]:
    async with conn.execute(
        "SELECT id, ordinal, text, kind, keys_json, chunk_ids_json FROM claim"
        " WHERE draft_section_id = ? ORDER BY ordinal",
        (section_id,),
    ) as cur:
        lignes = await cur.fetchall()

    extraits = {int(r[0]): json.loads(r[5]) for r in lignes}
    sources = await _sources(conn, {c for ids in extraits.values() for c in ids})
    positions = locate(content_qmd, [str(r[2]) for r in lignes])
    return [
        ClaimOut(
            id=int(r[0]),
            ordinal=int(r[1]),
            text=str(r[2]),
            kind=ClaimKind(str(r[3])),
            citation_keys=json.loads(r[4]),
            start=position[0] if position else None,
            end=position[1] if position else None,
            sources=[sources[c] for c in extraits[int(r[0])] if c in sources],
        )
        for r, position in zip(lignes, positions, strict=True)
    ]
