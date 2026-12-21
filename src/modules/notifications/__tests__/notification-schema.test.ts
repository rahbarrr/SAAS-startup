import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { NOTIFICATION_EVENT_TYPES } from "../domain";
import { SupabaseNotificationsRepository } from "../repository";

function inbox(errorCode?: string) {
  const attempts: (readonly string[])[] = [];
  const eq = vi.fn().mockReturnThis();
  const limit = vi.fn().mockReturnThis();
  const client = {
    from: (name: string) => ({
      select: vi.fn().mockReturnThis(),
      eq,
      in(column: string, values: readonly string[]) {
        expect(column).toBe("event_type");
        attempts.push(values);
        return this;
      },
      order: vi.fn().mockReturnThis(),
      limit,
      returns: async () => {
        if (name === "trip_audit_events" && attempts.length === 1 && errorCode)
          return { data: null, error: { code: errorCode } };
        return { data: [], error: null };
      },
    }),
  };
  const repo = new SupabaseNotificationsRepository(client as unknown as SupabaseClient);
  return {
    attempts,
    eq,
    limit,
    load: () =>
      repo.loadOrgCommittedNotificationDataset({ orgId: "team", userId: "employee" }),
  };
}

it("reads the new reminder types in one query on the current schema", async () => {
  const test = inbox();
  await test.load();
  expect(test.attempts).toEqual([NOTIFICATION_EVENT_TYPES]);
});

it("keeps the same tenant and row limit on a pre-reminder enum", async () => {
  const test = inbox("22P02");
  await test.load();
  expect(test.attempts).toEqual([
    NOTIFICATION_EVENT_TYPES,
    NOTIFICATION_EVENT_TYPES.filter(
      (type) => !["trip_upcoming", "checkout_due"].includes(type)
    ),
  ]);
  expect(test.eq.mock.calls.filter(([key]) => key === "organization_id")).toEqual(
    Array(5).fill(["organization_id", "team"])
  );
  expect(test.eq).toHaveBeenCalledWith("recipient_user_id", "employee");
  expect(test.limit.mock.calls).toEqual([[200], [200], [200]]);
});

it("does not retry or suppress a permission failure", async () => {
  const test = inbox("42501");
  await expect(test.load()).rejects.toThrow(
    "Failed to load committed notification events"
  );
  expect(test.attempts).toHaveLength(1);
});
