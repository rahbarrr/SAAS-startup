import { redirect } from "next/navigation";
import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import { PermissionDeniedState } from "@/components/ui/PermissionDeniedState";
import { hasAnyPermission } from "@/modules/tenancy/authorization";

export default async function LiveTrackingPage() {
  const { role } = await requireActiveWorkspace();
  if (!hasAnyPermission(role, ["tracking.view.organization", "tracking.view.team"])) {
    return (
      <PermissionDeniedState
        currentRole={role}
        requiredPermission="tracking.view.team"
        title="Team activity restricted"
        message="Open My Visits to view your own fieldwork."
      />
    );
  }
  redirect("/trips/progress");
}
