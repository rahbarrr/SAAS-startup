import type { WorkspaceTab } from "../components/WorkspaceTabs";
import type { MobileOrganizationMembership } from "../types";

const links = new Map<string, WorkspaceTab>([
  ["fieldtrack://workspace/today", "Home"],
  ["fieldtrack://workspace/trips", "Trips"],
  ["fieldtrack://workspace/visits", "Check In"],
  ["fieldtrack://workspace/history", "Activity"],
  ["fieldtrack://workspace/stores", "Stores"],
  ["fieldtrack://workspace/team", "Team"],
  ["fieldtrack://workspace/notifications", "Notifications"],
  ["fieldtrack://workspace/reports", "Reports"],
  ["fieldtrack://workspace/audit", "Audit"],
  ["fieldtrack://workspace/briefing", "Briefing"],
  ["fieldtrack://workspace/approvals", "Approvals"],
  ["fieldtrack://workspace/sync", "Sync"],
  ["fieldtrack://workspace/settings", "Profile"],
  ["fieldtrack://workspace/configuration", "Workspace settings"],
]);

export function workspaceLink(url: string) {
  return links.get(url);
}

export function canOpenWorkspaceTab(
  role: MobileOrganizationMembership["role"] | undefined,
  tab: WorkspaceTab
) {
  if (tab === "Briefing" || tab === "Audit" || tab === "Workspace settings") return role === "admin";
  if (tab === "Approvals" || tab === "Team") {
    return role === "admin" || role === "manager";
  }
  return Boolean(role);
}
