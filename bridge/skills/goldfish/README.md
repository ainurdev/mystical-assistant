# Goldfish spec review personas

Two reviewer personas and one standard, vendored unchanged from Google's
Elephant-Goldfish Model (https://github.com/google/elephant-goldfish-model,
commit 449cda076143fca87b6696bab59ca2c65d9f309a, Apache-2.0, see LICENSE):

- `comprehension.md`: agents/comprehension.md (a naive reader: paraphrase, undefined terms, assumed knowledge)
- `design_critic.md`: agents/design_critic.md (a hostile senior engineer: faulty assumptions, unmitigated risks)
- `feature-spec-standard.md`: resources/document_standards/feature-spec-standard.md (the critic's Target Standard)

Not a plugin: nothing loads this folder. Two callers point fresh subagents at the files:

- `.claude/skills/spec-goldfish` (this repo's superpowers flow, between spec approval and writing-plans);
- `bridge/rivendell.py` `_GOLDFISH_NOTE` (every single-task "Implement with AI" run, before it codes).

We run only these two of EGM's ~10 reviewers, doc-only and in parallel, and skip its
5-stage ceremony. On 2026-12-10 the pair anticipated about 6 of 9 later real fixes to
docs/superpowers/specs/limit-reset-resume-design.md for about 60k tokens (n=1, self-scored).
The one Blocker it raised was a format rule (no Alternatives section), so the callers
cap pure format findings at Nit.
