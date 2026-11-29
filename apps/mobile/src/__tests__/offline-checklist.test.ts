/// <reference types="node" />
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { expect, it, vi } from "vitest";
import type { MobileChecklistItem } from "../services/api";

let sqlite: DatabaseSync;
vi.mock("expo-sqlite", () => ({
  openDatabaseAsync: async () => ({
    execAsync: async (sql: string) => sqlite.exec(sql),
    runAsync: async (sql: string, ...args: SQLInputValue[]) =>
      sqlite.prepare(sql).run(...args),
    getAllAsync: async (sql: string, ...args: SQLInputValue[]) =>
      sqlite.prepare(sql).all(...args),
  }),
}));
vi.mock("@react-native-community/netinfo", () => ({ default: {} }));
vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
vi.mock("../services/pendingEvidence", () => ({}));
vi.mock("expo-secure-store", () => ({}));

it("restores the latest queued answers from disk after restart and local-to-server visit handoff", async () => {
  const folder = mkdtempSync(join(tmpdir(), "fieldtrack-checklist-"));
  const path = join(folder, "visits.db");
  sqlite = new DatabaseSync(path);
  try {
    const { queueVisitOperation } = await import("../services/visitOutbox");
    const item: MobileChecklistItem = {
      id: "q1",
      questionKey: "stock",
      label: "Stock",
      answerType: "number",
      answerValue: null,
      completedAt: null,
      required: true,
      flagged: false,
      answerText: null,
    };
    const enqueue = (
      id: string,
      value: number,
      scope = "employee",
      trip = "route",
      visit = "local:stop"
    ) =>
      queueVisitOperation(scope, id, trip, {
        kind: "checklist",
        params: [visit, item, value],
      });
    await enqueue("old", 12);
    await enqueue("current", 0);
    await enqueue("other-account", 3, "other");
    await enqueue("other-trip", 4, "employee", "other");
    await enqueue("other-visit", 5, "employee", "route", "local:other");
    await enqueue("rejected", 6);
    sqlite
      .prepare("UPDATE visit_outbox SET failure = 'Rejected' WHERE id = ?")
      .run("rejected");
    sqlite.close();
    vi.resetModules();
    sqlite = new DatabaseSync(path);
    const { loadQueuedChecklistAnswers, restoreQueuedChecklistAnswers } =
      await import("../services/visitOutbox");
    const pending = await loadQueuedChecklistAnswers("employee", "route");
    const serverItem = { ...item, id: "server-question" };
    for (const id of ["local:stop", "server-visit"]) {
      const restored = restoreQueuedChecklistAnswers(
        [serverItem],
        pending,
        id,
        "local:stop"
      );
      expect(restored[0]).toMatchObject({
        id: "server-question",
        answerValue: 0,
        completedAt: expect.any(String),
      });
    }
    const newQuestion = { ...serverItem, answerType: "boolean" as const };
    expect(
      restoreQueuedChecklistAnswers([newQuestion], pending, "server-visit", "local:stop")
    ).toEqual([newQuestion]);
  } finally {
    sqlite.close();
    rmSync(folder, { recursive: true });
  }
});
