"""Repérage exact d'une phrase dans du Quarto — US-UI-003.

Sont ignorés des deux côtés : les citations, l'emphase, la casse des blancs.
Tout le reste doit coïncider caractère pour caractère.
"""

from __future__ import annotations

import re

# Une citation, encadrée ou nue, et le blanc qui la précède : « …prolongée [@k]. »
_CITATION = re.compile(r"\s*\[[^\]\n]*@[^\]\n]*\]|\s*(?<![\w@])@[A-Za-z][\w:.-]*\w")
_EMPHASE = frozenset("*_`")
_FIN = " .!?…;:"


def _reduire(texte: str) -> tuple[str, list[int]]:
    """Texte sans marques, et pour chaque caractère gardé sa position d'origine."""
    ignores: set[int] = set()
    for m in _CITATION.finditer(texte):
        ignores.update(range(m.start(), m.end()))

    garde: list[str] = []
    index: list[int] = []
    for i, c in enumerate(texte):
        if i in ignores or c in _EMPHASE:
            continue
        if c.isspace():
            if garde and garde[-1] == " ":
                continue
            c = " "
        garde.append(c)
        index.append(i)
    return "".join(garde), index


def _utf16(texte: str, position: int) -> int:
    return len(texte[:position].encode("utf-16-le")) // 2


def locate(content: str, phrases: list[str]) -> list[tuple[int, int] | None]:
    """Position de chaque phrase dans `content`, en unités UTF-16, ou None.

    Deux phrases ne se chevauchent jamais : une phrase répétée prend
    l'occurrence suivante. La citation qui suit fait partie du passage.
    """
    reduit, index = _reduire(content)
    pris: list[tuple[int, int]] = []
    positions: list[tuple[int, int] | None] = []

    for phrase in phrases:
        aiguille = _reduire(phrase)[0].strip().rstrip(_FIN)
        trouve = None
        debut = reduit.find(aiguille) if aiguille else -1
        while debut != -1:
            fin = debut + len(aiguille)
            coupe_un_mot = (debut > 0 and reduit[debut - 1].isalnum()) or (
                fin < len(reduit) and reduit[fin].isalnum()
            )
            if not coupe_un_mot and all(fin <= a or debut >= b for a, b in pris):
                trouve = (debut, fin)
                break
            debut = reduit.find(aiguille, debut + 1)
        if trouve is None:
            positions.append(None)
            continue

        pris.append(trouve)
        a, b = index[trouve[0]], index[trouve[1] - 1] + 1
        suite = _CITATION.match(content, b)
        if suite:
            b = suite.end()
        if b < len(content) and content[b] in ".!?…":
            b += 1
        positions.append((_utf16(content, a), _utf16(content, b)))
    return positions
