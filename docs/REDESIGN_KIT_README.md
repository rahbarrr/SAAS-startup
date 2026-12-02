# FieldTrack Codex Redesign Kit

Ready-to-use specifications, one repository-local skill, six original mockup screenshots, and a task prompt. No production code changes are included.

## Install safely
1. Unzip into a temporary directory. Open your existing FieldTrack repository in Codex.
2. Copy `docs/` and `.agents/skills/fieldtrack-design/` into the repository, merging directories. If any filenames already exist, compare and merge rather than replacing them. Copy `EXECUTION_PROMPT.txt` to the root or keep it separately.
3. If root `AGENTS.md` already exists, merge the supplied addendum into it; do not overwrite it. If absent, copy the supplied file. Preserve nested instructions. Verify `.agents/skills/fieldtrack-design/SKILL.md` is present (dot-folders may be hidden). Restart or reopen Codex if skill discovery does not refresh. Explicit reading works even without automatic discovery.
4. Paste `EXECUTION_PROMPT.txt` into Codex. Ask it to audit first and start M0/M1. Review the first real screenshots before accepting broad visual changes.

The `docs/references/index.html` gallery is an offline, static design reference, not a working app. PNGs are original illustrative screens and contain synthetic data. Do not copy mock metrics into production. Competitor source links are in `docs/references/SOURCES.md`. The kit uses FieldTrack as a working name, a proposed indigo palette, and the supplied architecture report plus founder's later privacy direction. The actual repo, installed skills, backend, device builds and service availability have not been verified.

## Five core files
- AGENTS.md — persistent agent rules (merge carefully)
- docs/DESIGN.md — visual contract
- docs/PRODUCT.md — functional and privacy contract
- docs/REDESIGN_PLAN.md — living milestone plan
- docs/QA_CHECKLIST.md — release gates

## Optional skills and tools
Use official frontend design, existing Unslop, Playwright, Expo and Maestro workflows only if present/compatible. The provided skill is self-contained. Codex skill and repository guidance references: https://developers.openai.com/blog/skills-agents-sdk ; https://developers.openai.com/blog/designing-delightful-frontends-with-gpt-5-4 ; https://developers.openai.com/cookbook/articles/codex_exec_plans . No paid build or tool usage is authorized by this package.
