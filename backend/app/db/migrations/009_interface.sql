-- Migration 009 — ce que l'interface doit pouvoir montrer (US-801, US-UI-003).
--
-- Quatre informations existaient à un moment du traitement et disparaissaient
-- avant que l'auteur puisse les voir :
--
-- 1. la nature de chaque affirmation (sourcée, synthèse, hypothèse, limite),
--    produite par le rédacteur puis réduite à deux compteurs ;
-- 2. l'origine d'une version : écrite par le modèle, retouchée à la main,
--    remise depuis une version antérieure ;
-- 3. la décision de l'auteur sur une citation qu'il a retirée de son texte ;
-- 4. les questions de recherche et la note de méthode du plan.
--
-- Rien n'est réinféré pour l'existant : une section antérieure à cette
-- migration n'a pas d'affirmations enregistrées, et l'interface le dit.

CREATE TABLE claim (
  id               INTEGER PRIMARY KEY,
  draft_section_id INTEGER NOT NULL REFERENCES draft_section(id) ON DELETE CASCADE,
  ordinal          INTEGER NOT NULL,
  text             TEXT NOT NULL,
  kind             TEXT NOT NULL
    CHECK (kind IN ('sourced','synthesis','hypothesis','limitation')),
  keys_json        TEXT NOT NULL DEFAULT '[]',
  chunk_ids_json   TEXT NOT NULL DEFAULT '[]',
  UNIQUE(draft_section_id, ordinal)
);

ALTER TABLE draft_section
  ADD COLUMN origin TEXT NOT NULL DEFAULT 'generated'
  CHECK (origin IN ('generated','manual','restored'));

-- Une citation retirée n'est jamais supprimée : la ligne garde la trace qu'une
-- affirmation a été rattachée à une source, et la date de la décision.
ALTER TABLE citation ADD COLUMN withdrawn_at TEXT;

ALTER TABLE plan ADD COLUMN research_questions_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE plan ADD COLUMN methodology_note TEXT NOT NULL DEFAULT '';

-- Disposition des panneaux, propre au projet (ADR-011, point 3).
ALTER TABLE project ADD COLUMN ui_layout_json TEXT;
