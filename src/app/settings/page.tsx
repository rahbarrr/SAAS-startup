import Link from "next/link";
import type { ReactNode } from "react";
import { VisitChecklistTemplateForm } from "@/components/settings/VisitChecklistTemplateForm";
import { SettingsClient } from "@/components/settings/SettingsClient";
import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import { hasPermission } from "@/modules/tenancy/authorization";

export const metadata = {
  title: "Settings & Profile | FieldTrack",
  description:
    "Enterprise workspace settings, user preferences, notification rules, security, and subscription.",
};

export default async function SettingsPage(): Promise<ReactNode> {
  const { user, activeOrg, role, supabase } = await requireActiveWorkspace();
  const canManageOrg = hasPermission(role, "settings.organization");

  const checklist =
    role === "manager"
      ? await supabase
          .from("visit_checklist_templates")
          .select("revision, items")
          .eq("organization_id", activeOrg.id)
          .eq("manager_user_id", user.id)
          .maybeSingle()
      : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.75rem" }}>
      {/* Page Heading Section */}
      <section className="page-header" aria-labelledby="settings-heading">
        <div className="page-header-text">
          <p className="page-eyebrow">
            {canManageOrg ? "Workspace Configuration" : "Personal Account"}
          </p>
          <h1 id="settings-heading" className="page-title">
            {canManageOrg ? "Workspace settings" : "Profile and settings"}
          </h1>
          <p className="page-subtitle">
            {canManageOrg
              ? "View workspace details, privacy, billing, and your profile."
              : "View your workspace role, notification inbox, and display theme."}
          </p>
        </div>
      </section>

      {role === "admin" && (
        <div>
          <Link className="btn btn-secondary" href="/onboarding/setup">
            Workspace setup guide
          </Link>
        </div>
      )}
      {/* Interactive Settings Client */}
      <SettingsClient
        activeOrg={{
          id: activeOrg.id,
          name: activeOrg.name,
          slug: activeOrg.slug,
          status: activeOrg.status,
        }}
        userEmail={user.email ?? ""}
        userRole={role}
      />
      {checklist?.error ? (
        <p role="alert">Could not load the team checklist. Refresh to try again.</p>
      ) : checklist ? (
        <VisitChecklistTemplateForm
          orgId={activeOrg.id}
          initialRevision={checklist.data?.revision ?? null}
          initialItems={
            checklist.data?.items ?? [
              {
                label: "Primary shelf display matches current planogram",
                answerType: "boolean",
                required: true,
              },
              {
                label: "Promotional price tags and POS signage are visible",
                answerType: "boolean",
                required: true,
              },
              {
                label: "Number of out-of-stock SKUs observed",
                answerType: "number",
                required: false,
              },
            ]
          }
        />
      ) : null}
    </div>
  );
}
