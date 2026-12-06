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
    getFirstAsync: async (sql: string, ...args: SQLInputValue[]) =>
      sqlite.prepare(sql).get(...args),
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

it("keeps saved notes through a restart and visit ID change, scoped to the signed-in employee", async () => {
  const folder = mkdtempSync(join(tmpdir(), "fieldtrack-notes-"));
  const path = join(folder, "visits.db");
  sqlite = new DatabaseSync(path);
  try {
    vi.resetModules();
    const { saveVisitNoteDraft } = await import("../services/visitDrafts");
    await saveVisitNoteDraft("employee", "local:stop", "Shelf needs restocking");
    sqlite
      .prepare("INSERT INTO visit_ids VALUES (?, ?, ?)")
      .run("employee", "local:stop", "server-visit");
    sqlite.close();
    vi.resetModules();
    sqlite = new DatabaseSync(path);
    const drafts = await import("../services/visitDrafts");
    expect(await drafts.loadVisitNoteDraft("employee", "server-visit")).toBe(
      "Shelf needs restocking"
    );
    expect(await drafts.loadVisitNoteDraft("other", "server-visit")).toBeNull();
    await drafts.saveVisitNoteDraft("employee", "server-visit", "");
    expect(await drafts.loadVisitNoteDraft("employee", "local:stop")).toBe("");
    await drafts.clearVisitNoteDraft("employee", "server-visit");
    expect(await drafts.loadVisitNoteDraft("employee", "local:stop")).toBeNull();
    await drafts.saveVisitNoteDraft("employee", "server-visit", "Unsynced note");
    await drafts.clearVisitDrafts();
    expect(await drafts.loadVisitNoteDraft("employee", "server-visit")).toBeNull();
  } finally {
    sqlite.close();
    rmSync(folder, { recursive: true });
  }
});

it("recovers an already-confirmed visit and its server checklist after an offline restart", async () => {
  const folder = mkdtempSync(join(tmpdir(), "fieldtrack-active-visit-"));
  const path = join(folder, "visits.db");
  sqlite = new DatabaseSync(path);
  const visit = {
    id: "confirmed",
    tripStopId: "stop",
    checkedInAt: "2026-11-30T06:30:00.000Z",
    checkedOutAt: null,
    notes: "Server note",
    status: "in_progress" as const,
  };
  const question: MobileChecklistItem = {
    id: "q1",
    questionKey: "stock",
    label: "Stock",
    answerType: "number",
    answerValue: 0,
    completedAt: visit.checkedInAt,
    required: true,
    flagged: false,
    answerText: null,
  };
  try {
    vi.resetModules();
    const before = await import("../services/visitDrafts");
    await before.saveActiveVisitSnapshot("employee", "route", visit);
    await before.saveVisitChecklistSnapshot("employee", {
      visit,
      checklistItems: [question],
      evidence: [],
    });
    sqlite.close();
    vi.resetModules();
    sqlite = new DatabaseSync(path);
    const after = await import("../services/visitDrafts");
    expect(await after.loadActiveVisitSnapshot("employee", "route")).toEqual(visit);
    expect(await after.loadActiveVisitSnapshot("employee", "other-route")).toBeNull();
    expect(await after.loadActiveVisitSnapshot("other", "route")).toBeNull();
    expect(await after.loadVisitChecklistSnapshot("employee", visit.id)).toEqual({
      tripStopId: "stop",
      checklistItems: [question],
    });
    expect(await after.loadVisitChecklistSnapshot("other", visit.id)).toBeNull();
    await after.clearCompletedVisitSnapshots("employee", "route", "older-visit");
    expect(await after.loadActiveVisitSnapshot("employee", "route")).toEqual(visit);
    await after.clearCompletedVisitSnapshots("employee", "route", visit.id);
    expect(await after.loadActiveVisitSnapshot("employee", "route")).toBeNull();
    expect(await after.loadVisitChecklistSnapshot("employee", visit.id)).toBeNull();
  } finally {
    sqlite.close();
    rmSync(folder, { recursive: true });
  }
});

it("requires a loaded checklist and saved answers for every required question", async () => {
  const { requiredChecklistComplete } = await import("../services/visitOutbox");
  const required = { required: true, completedAt: null };
  const optional = { required: false, completedAt: null };
  const answered = { ...required, completedAt: "2026-12-06T09:00:00Z" };

  expect(requiredChecklistComplete(null)).toBe(false);
  expect(requiredChecklistComplete([answered, required, optional])).toBe(false);
  expect(requiredChecklistComplete([answered, optional])).toBe(true);
  expect(requiredChecklistComplete([])).toBe(true);
});
