import type { MobileAuthSession } from "../types";

export const locationSession = {
  baseUrl: "https://example.test",
  accessToken: "token",
  user: { id: "emp-1", email: "employee@example.test" },
  activeOrgId: "org-1",
  activeTripId: "trip-1",
  organizations: ["org-1", "org-2"].map((id) => ({
    organization: { id, name: "FieldTrack", slug: id, status: "active" },
    status: "active",
    role: "field_employee",
  })),
} satisfies MobileAuthSession;
