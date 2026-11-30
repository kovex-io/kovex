# Kovex

The project instructions for every agent are in `AGENTS.md`, imported here so there is one copy:

@AGENTS.md

Read before changing code:

- `docs/NORTHSTAR.md`: better DX, fastest, lightweight.
- `docs/GUIDELINES.md`: reuse first, no magic values, say each thing once, no thin helpers, OOP, SOLID, patterns, self-documenting code without comments, security, tests.

## Claude-specific

- Before adding a type, constant, message or helper, search for an existing one (`AGENTS.md`, "Before you add code: search first").
- Before finishing or committing, run `pnpm typecheck && pnpm test`, then follow `.claude/skills/kovex-code-review/SKILL.md`. It extends `docs/REVIEW.md`, the checklist for human reviewers.
- When dispatching a reviewer subagent, give it the skill's path, `docs/GUIDELINES.md`, the diff range, and the instruction to stay read-only.
- Commits carry no attribution trailers. Do not push, merge or rewrite history without being asked.
