# Production auth and onboarding release runbook

Production project `lrolhonkrjhuwgnmcdsj` reached migration `20261128000001` on November 29, 2026. The onboarding and invitation migrations are already included.

## Backup and release

1. For a new migration follow the [production release process](release-process.md). Confirm the project, review the pending SQL and dry run, and supply a reference to a verified backup in private storage. Use an opaque reference suitable for the public workflow log. The protected job checks its temporary dump locally and only uploads a dump when the repository is private.
2. Verify migration history reaches `20261029000019` (and the current release
   head) and confirm these objects exist:
   `organizations.industry`, `organizations.company_size`,
   `organization_subscriptions`, and
   `create_organization_with_company_profile(text,text,text,text,text,text,text)`,
   `create_organization_invitation(uuid,text,org_role,text,timestamptz,text)`,
   `claim_organization_invitation_email(uuid,uuid)`,
   `record_organization_invitation_email(uuid,uuid,boolean,text,text)`, and the
   one-pending-invitation unique index.
3. Run the repository migration lint, typecheck, unit tests, integration tests,
   and production build.
4. Smoke-test Google sign-in with a test account, complete company onboarding,
   refresh the browser, and verify that the account returns to the created
   workspace. Do not use production customer records as fixtures.

If the migration approval is not granted, leave production unchanged and use
the fallback invitation/signup link behavior while the release is reviewed.
