---
name: spec-goldfish
description: Use after a written spec is approved and before writing-plans (brainstorming's architectural path), or when the user says "goldfish it", "fresh-eyes review of the spec", "review this design doc". Two fresh doc-only reviewers (comprehension + design critic) read only the spec, in parallel.
---

# Goldfish spec review

The author of a spec can't see what it leaves unsaid: they fill the gaps from the
conversation. Two reviewers who see **only the document** can. Pattern and personas:
Google's Elephant-Goldfish Model, vendored in `bridge/skills/goldfish/` (read its README).
About a minute and about 60k tokens.

## Steps

1. **Dispatch two subagents in ONE message** (Agent tool, `general-purpose`, run in
   parallel). Each brief holds only what is below: no summary of the conversation,
   no hint of what you expect them to find, no repo paths but these.

   Comprehension:
   > Read `<abs repo>/bridge/skills/goldfish/comprehension.md`; it is your persona.
   > Mode: REVIEW. Target document: `<abs path to spec>`, the whole file.
   > Read only those two files: not the code, not other docs, not git history.
   > Report in the persona's output format.

   Design critic:
   > Read `<abs repo>/bridge/skills/goldfish/design_critic.md`; it is your persona.
   > Mode: REVIEW. Target document: `<abs path to spec>`, the whole file.
   > Target Standard: `<abs repo>/bridge/skills/goldfish/feature-spec-standard.md`.
   > Read only those three files: not the code, not other docs, not git history.
   > A missing section is at most a Nit unless it hides a real risk; spend your
   > findings on behaviour, failure modes and assumptions.
   > Report in the persona's output format.

2. **Triage every finding yourself**, now with full context:
   - the comprehension paraphrase is wrong: the spec misleads, fix the passage;
   - a real gap the code or the conversation answers: write the answer into the spec;
   - a real gap nobody has answered: it is a question for your human partner;
   - noise (a general term, a format rule, out of scope): drop it, say why in one line.
3. **Fix the spec inline** for everything you can settle, and commit it.
4. **Report**: one short list of open questions (ask them with AskUserQuestion, one
   decision per card) and a line on what you fixed and dropped. When nothing is open,
   say so and go on.
5. **Then writing-plans.** A fix that changed the design (not just its wording) goes back
   to your human partner for a nod first.

## Don't

- Don't run it on a bounded change's chat design: there is no doc to read.
- Don't give the reviewers your plan, the code, or "focus on X": it anchors them.
- Don't loop. One pass; a second only if the spec was rewritten, not patched.
