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
