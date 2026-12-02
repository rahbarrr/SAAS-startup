---
name: fieldtrack-design
description: Redesign, implement, or review FieldTrack web and Expo native UI, dashboards, charts, trip and visit workflows, role-based navigation, responsiveness, accessibility, and anti-AI-slop quality while preserving real functionality and privacy.
---

# FieldTrack design workflow

Use for FieldTrack frontend implementation or review. For unrelated backend-only work, do not load this skill unless UI integration is affected. Explicit user instructions and repository guidance take precedence.

1. Read root and nested AGENTS.md, docs/DESIGN.md, docs/PRODUCT.md, current milestone in docs/REDESIGN_PLAN.md, relevant docs/QA_CHECKLIST.md sections. Inspect the actual PNG reference(s) under docs/references, not only filenames. If unavailable, use the visual contract and record limitation.
2. Inspect repository paths, existing components, data hooks, status enums, role guards, package versions and tests. Identify smallest functional vertical slice; preserve data contracts. Use available frontend, Unslop, Playwright, Expo or Maestro skills only if installed and applicable. Do not pretend a skill is available; fall back to direct tooling.
3. Design the screen around its job: one primary next action, clear status, meaningful hierarchy, restrained visuals, real data. Reuse primitives and semantic tokens. Keep desktop analytics dense and native field workflows task-first; never copy a desktop grid into a phone.
4. Implement the screen and its actual data/actions together. Include role scope, validation, loading/empty/error/offline, accessibility and navigation. Avoid decorative charts or fabricated values. Keep existing server authorization and privacy; report missing capabilities instead of simulating them. For location, treat device events as candidates until verified.
5. Run the smallest relevant test and visual review. Capture screenshot(s) at target widths or device sizes; inspect pixels and fix clipping, spacing, hierarchy, readability, icon consistency and touch targets. Test keyboard/focus and dark mode. Use real test records or clearly labeled isolated fixtures.
6. Run milestone-level checks, update REDESIGN_PLAN.md with evidence, decisions, test commands/exit codes and blockers. Never claim unrun tests or release to production. If paid build, external account changes or data migration needed, report and obtain authorization first.

## Review checklist
- Is the screen’s purpose obvious within five seconds? Is the primary action real and permission-aware?
- Are all visible controls wired or explicitly unavailable with explanation? No fake success, fake GPS, mock production data, emoji icons or arbitrary design flourishes.
- Do charts reconcile with filters and totals, and offer accessible alternatives?
- Does it remain usable at 320px and native font scaling? Are focus, touch targets, safe areas and keyboard handled?
- Is privacy preserved, especially trip-scoped geofence behavior and no continuous manager location feed?

Return changed files, implementation summary, visual evidence, tests actually run, and unresolved blockers. Keep this skill short; use the five specification files for detailed policy.
