import { describe, expect, it } from "vitest";
import { canOpenWorkspaceTab, workspaceLink } from "./workspaceNavigation";

describe("Android workspace navigation", () => {
  it.each(["Approvals", "Team"] as const)("guards %s by role", (screen) => {
    expect(canOpenWorkspaceTab("field_employee", screen)).toBe(false);
    expect(canOpenWorkspaceTab("manager", screen)).toBe(true);
    expect(canOpenWorkspaceTab("admin", screen)).toBe(true);
    expect(canOpenWorkspaceTab(undefined, screen)).toBe(false);
  });

  it("offers reports to signed-in employees and management", () => {
    expect(canOpenWorkspaceTab("field_employee", "Reports")).toBe(true);
    expect(canOpenWorkspaceTab("manager", "Reports")).toBe(true);
    expect(canOpenWorkspaceTab(undefined, "Reports")).toBe(false);
  });

  it("opens the audit log only for administrators, including from a deep link", () => {
    const audit = workspaceLink("fieldtrack://workspace/audit");
    expect(audit).toBe("Audit");
    expect(canOpenWorkspaceTab(undefined, "Audit")).toBe(false);
    expect(canOpenWorkspaceTab("field_employee", "Audit")).toBe(false);
    expect(canOpenWorkspaceTab("manager", "Audit")).toBe(false);
    expect(canOpenWorkspaceTab("admin", "Audit")).toBe(true);
  });

  it("restricts the daily briefing and its link to administrators", () => {
    expect(workspaceLink("fieldtrack://workspace/briefing")).toBe("Briefing");
    expect(canOpenWorkspaceTab("admin", "Briefing")).toBe(true);
    expect(canOpenWorkspaceTab("manager", "Briefing")).toBe(false);
    expect(canOpenWorkspaceTab("field_employee", "Briefing")).toBe(false);
    expect(canOpenWorkspaceTab(undefined, "Briefing")).toBe(false);
  });

  it("restricts workspace configuration to administrators", () => {
    expect(workspaceLink("fieldtrack://workspace/configuration")).toBe(
      "Workspace settings"
    );
    expect(canOpenWorkspaceTab("admin", "Workspace settings")).toBe(true);
    expect(canOpenWorkspaceTab("manager", "Workspace settings")).toBe(false);
    expect(canOpenWorkspaceTab("field_employee", "Workspace settings")).toBe(false);
  });

  it("routes known links without accepting unauthenticated or arbitrary destinations", () => {
    expect(workspaceLink("fieldtrack://workspace/stores")).toBe("Stores");
    expect(workspaceLink("fieldtrack://workspace/settings")).toBe("Profile");
    expect(workspaceLink("https://example.com/workspace/stores")).toBeUndefined();
    expect(workspaceLink("constructor")).toBeUndefined();
    expect(canOpenWorkspaceTab(undefined, "Stores")).toBe(false);
    expect(canOpenWorkspaceTab("field_employee", "Stores")).toBe(true);
  });
});
