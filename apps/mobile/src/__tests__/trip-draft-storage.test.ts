import { describe, expect, it, vi } from "vitest";
const database = vi.hoisted(() => ({
  execAsync: vi.fn(),
  runAsync: vi.fn(),
  getFirstAsync: vi.fn(),
}));
vi.mock("expo-sqlite", () => ({ openDatabaseAsync: async () => database }));
import {
  loadTripFormDraft,
  saveTripFormDraft,
  clearTripFormDraft,
  clearVisitDrafts,
} from "../services/visitDrafts";

describe("local trip form drafts", () => {
  it("restores the route and selected store times after reopening an offline draft", async () => {
    const draft = {
      fields: {
        title: "Visit plan",
        purpose: "Check stock",
        startDate: "2026-12-15",
        endDate: "2026-12-15",
      },
      route: {
        startLocation: "Office",
        destinationCity: "Delhi",
        travelMode: "train" as const,
        latitude: "",
        longitude: "",
      },
      stops: ["store-2", "store-1"],
      schedule: {
        "store-1": {
          name: "Depot",
          city: "Delhi",
          plannedAt: "2026-12-15T10:00:00Z",
          minutes: "15",
        },
      },
    };
    await saveTripFormDraft("account-b", draft);
    database.getFirstAsync.mockResolvedValueOnce({
      draft: database.runAsync.mock.lastCall?.[2],
    });
    expect(await loadTripFormDraft("account-b")).toEqual(draft);
  });
  it("scopes saved drafts to backend, account and workspace and clears them on sign-out", async () => {
    const draft = {
      fields: { title: "Audit", purpose: "", startDate: "", endDate: "" },
      stops: ["store-1"],
    };
    database.getFirstAsync
      .mockResolvedValueOnce({ draft: JSON.stringify(draft) })
      .mockResolvedValueOnce(null);
    await saveTripFormDraft("account-a", draft);
    expect(database.runAsync).toHaveBeenCalledWith(
      expect.stringContaining("INSERT OR REPLACE"),
      "account-a",
      JSON.stringify(draft)
    );
    expect(await loadTripFormDraft("account-a")).toEqual(draft);
    expect(await loadTripFormDraft("account-b")).toBeNull();
    expect(database.getFirstAsync).toHaveBeenLastCalledWith(
      expect.any(String),
      "account-b"
    );
    await clearTripFormDraft("account-a");
    expect(database.runAsync).toHaveBeenLastCalledWith(
      expect.stringContaining("DELETE"),
      "account-a"
    );
    await clearVisitDrafts();
    expect(database.execAsync).toHaveBeenLastCalledWith(
      expect.stringContaining("DELETE FROM trip_form_drafts")
    );
  });
});
