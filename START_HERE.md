# SpectraEarth agent kit

Copy the contents of this kit into your project repository (or unzip into a separate folder and merge carefully into existing work). Do not overwrite existing repository instructions without reviewing and merging them.

- `AGENTS.md` — persistent project contract; place at repository root.
- `docs/architecture.md` — repository layout, API boundaries and data flow.
- `docs/design-system.md` — complete Scientific Atlas UI spec, routes, theme, typography, states and QA.
- `docs/implementation-prompts.md` — entire 13-phase plan with testing and commit instructions.
- `prompts/00-foundation.md` through `prompts/12-submission.md` — individual copy-ready prompts.
- `.agents/skills/*/SKILL.md` — project-local reusable guides. Keep the dot-directory when copying. Agents that do not automatically discover these files must read them explicitly as referenced in AGENTS.md. These are project files, not globally installed skills.

Provide the official handbook and problem sheet to the coding agent separately. If using a fresh repository, keep the kit files for the foundation commit along with the implemented scaffold, avoiding dummy commits. Run the phases in order. Commit only completed meaningful milestones and their genuine tests. Give the agent the current phase prompt, not all phases as a mandate to do everything at once.

## Starting prompt

Read AGENTS.md, docs/architecture.md, docs/design-system.md, the applicable project skills and official SDG-01 documents. Implement prompts/00-foundation.md only. Run tests, fix failures and create its actual local commit. Report the test commands, results, limitations and SHA. Stop after Phase 00. On later turns, implement only the next requested phase prompt, checking existing code and commit history first.

## Recovery

If any stage fails, read the recovery prompt in docs/implementation-prompts.md and have the agent reproduce, fix and test the current stage. Do not advance with fabricated success.

This kit is a specification/instruction package. It is not the implemented application and does not contain satellite data, executable software, font binaries or completed benchmark results.
