<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# FieldTrack repository guidance — redesign addendum

> Merge this guidance into an existing root AGENTS.md; do not overwrite existing instructions. Keep more specific directory instructions and security requirements. FieldTrack is a working product name.

## Read before frontend work

- `docs/DESIGN.md` — visual contract; inspect the PNG references for the relevant screen.
- `docs/PRODUCT.md` — functional contract and explicit privacy requirements.
- `docs/REDESIGN_PLAN.md` — live implementation plan, decisions, status and blockers.
- `docs/QA_CHECKLIST.md` — release gates and test matrix.
- Invoke `$fieldtrack-design` when available; otherwise read `.agents/skills/fieldtrack-design/SKILL.md` directly.

## Engineering rules

- Inspect actual repository, lockfiles, scripts, workspace paths, route tree, authorization, schema, tests and current behavior before editing. Existing implementation may differ from planning docs; record discrepancies. Do not assume paths or installed dependencies.
- Preserve existing behavior, data contracts, tenant isolation, RLS, role enforcement, auth, evidence privacy, billing, location logic and integrations. No destructive DB migrations, credential changes, production deployments, paid cloud builds, dependency upgrades or external writes without explicit authorization. Use local/staging and a separate branch; do not discard uncommitted work.
- Use existing compatible primitives and dependencies first. Share semantic tokens, domain types, validation and authorization helpers where already feasible; keep native and web presentation platform-specific. No wholesale architecture rewrite, duplicated business logic or fake data in production.
- All visible actions must work or be explicitly unavailable with a truthful explanation. Loading, empty, error, offline and disabled states are mandatory. Never fabricate GPS, approval, email delivery, payment or analytics success. Never log secrets or raw location in screenshots, telemetry or error messages.
- Role UI is not authorization. Verify direct routes, API calls, storage and database policies; managers must not see unrelated teams, employees must not see other employees' private data. Do not weaken restrictions to unblock UI.
- Design for 320px web through desktop, native Android/iOS safe areas, keyboard, reduced motion and screen readers. Use consistent Lucide or existing line icons; no emoji navigation, gratuitous gradients or generic card grids. Respect existing localization and timezones.
- Run repository-supported checks and record exact commands, exit codes and evidence. Do not claim a test passed if not executed. Never merge or release automatically.

## Reporting

For each milestone update REDESIGN_PLAN.md: completed scope, changed files, actual tests, screenshots, decisions, blockers, remaining work. Work in vertical slices; avoid unrelated changes. If guidance conflicts, follow explicit user instructions, security constraints and current verified domain contracts; flag genuine incompatibilities instead of silently resolving them.
