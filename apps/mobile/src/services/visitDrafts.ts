import { openDatabaseAsync } from "expo-sqlite";
import type { MobileTrip } from "../types";
import type { MobileChecklistItem, MobileVisitDetail, MobileVisitSummary } from "./api";

let database: ReturnType<typeof openDatabaseAsync> | undefined;

export function getDatabase() {
  database ??= openDatabaseAsync("fieldtrack-visit-drafts.db")
    .then(async (db) => {
      await db.execAsync(`
      CREATE TABLE IF NOT EXISTS workspace_read_cache (
        scope TEXT NOT NULL, resource TEXT NOT NULL, payload TEXT NOT NULL,
        updated_at INTEGER NOT NULL, PRIMARY KEY (scope, resource)
      );
      CREATE TABLE IF NOT EXISTS visit_history_cache (scope TEXT PRIMARY KEY NOT NULL,payload TEXT NOT NULL,updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS store_directory_cache (
        scope TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS trip_form_drafts (
        scope TEXT PRIMARY KEY NOT NULL, draft TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS checklist_drafts (
        scope TEXT NOT NULL, visit_id TEXT NOT NULL, question_id TEXT NOT NULL, answer TEXT NOT NULL,
        PRIMARY KEY (scope, visit_id, question_id)
      );
      CREATE TABLE IF NOT EXISTS visit_outbox (
        scope TEXT NOT NULL, id TEXT NOT NULL, trip_id TEXT NOT NULL, payload TEXT NOT NULL,
        created_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt INTEGER NOT NULL DEFAULT 0, failure TEXT,
        PRIMARY KEY (scope, id)
      );
      CREATE TABLE IF NOT EXISTS visit_ids (
        scope TEXT NOT NULL, local_id TEXT NOT NULL, server_id TEXT NOT NULL,
        PRIMARY KEY (scope, local_id)
      );
      CREATE TABLE IF NOT EXISTS active_visit_snapshots (
        scope TEXT NOT NULL, trip_id TEXT NOT NULL, visit_id TEXT NOT NULL, visit TEXT NOT NULL,
        PRIMARY KEY (scope, trip_id)
      );
      CREATE TABLE IF NOT EXISTS visit_checklist_snapshots (
        scope TEXT NOT NULL, visit_id TEXT NOT NULL, checklist TEXT NOT NULL,
        PRIMARY KEY (scope, visit_id)
      );
      CREATE TABLE IF NOT EXISTS visit_note_drafts (
        scope TEXT NOT NULL, visit_id TEXT NOT NULL, notes TEXT NOT NULL,
        PRIMARY KEY (scope, visit_id)
      );
      CREATE TABLE IF NOT EXISTS location_outbox (
        scope TEXT NOT NULL, id TEXT NOT NULL, captured_at INTEGER NOT NULL,
        payload TEXT NOT NULL, PRIMARY KEY (scope, id)
      );
      CREATE TABLE IF NOT EXISTS trip_snapshots (
        scope TEXT NOT NULL, trip_id TEXT NOT NULL, trip TEXT NOT NULL,
        PRIMARY KEY (scope, trip_id)
      );
    `);
      return db;
    })
    .catch((error) => {
      database = undefined;
      throw error;
    });
  return database;
}

export async function loadAnswerDraft(
  scope: string,
  visitId: string,
  questionId: string
) {
  const row = await (
    await getDatabase()
  ).getFirstAsync<{ answer: string }>(
    "SELECT answer FROM checklist_drafts WHERE scope = ? AND visit_id = ? AND question_id = ?",
    scope,
    visitId,
    questionId
  );
  return row
    ? { answer: JSON.parse(row.answer) as MobileChecklistItem["answerValue"] }
    : null;
}

export async function saveAnswerDraft(
  scope: string,
  visitId: string,
  questionId: string,
  answer: MobileChecklistItem["answerValue"]
) {
  await (
    await getDatabase()
  ).runAsync(
    "INSERT OR REPLACE INTO checklist_drafts (scope, visit_id, question_id, answer) VALUES (?, ?, ?, ?)",
    scope,
    visitId,
    questionId,
    JSON.stringify(answer)
  );
}

export async function clearAnswerDraft(
  scope: string,
  visitId: string,
  questionId: string
) {
  await (
    await getDatabase()
  ).runAsync(
    "DELETE FROM checklist_drafts WHERE scope = ? AND visit_id = ? AND question_id = ?",
    scope,
    visitId,
    questionId
  );
}

export async function clearVisitDrafts() {
  await (
    await getDatabase()
  ).execAsync(
    "DELETE FROM workspace_read_cache; DELETE FROM visit_history_cache; DELETE FROM store_directory_cache; DELETE FROM trip_form_drafts; DELETE FROM visit_ids; DELETE FROM checklist_drafts; DELETE FROM visit_note_drafts; DELETE FROM active_visit_snapshots; DELETE FROM visit_checklist_snapshots; DELETE FROM trip_snapshots; DELETE FROM visit_outbox; DELETE FROM location_outbox;"
  );
}

export async function loadActiveVisitSnapshot(scope: string, tripId: string) {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ visit: string }>(
    "SELECT visit FROM active_visit_snapshots WHERE scope = ? AND trip_id = ?",
    scope,
    tripId
  );
  return row ? (JSON.parse(row.visit) as MobileVisitSummary) : null;
}

export async function saveActiveVisitSnapshot(
  scope: string,
  tripId: string,
  visit: MobileVisitSummary | null
) {
  const db = await getDatabase();
  if (visit) {
    await db.runAsync(
      "INSERT OR REPLACE INTO active_visit_snapshots (scope, trip_id, visit_id, visit) VALUES (?, ?, ?, ?)",
      scope,
      tripId,
      visit.id,
      JSON.stringify(visit)
    );
  } else {
    await db.runAsync(
      "DELETE FROM active_visit_snapshots WHERE scope = ? AND trip_id = ?",
      scope,
      tripId
    );
  }
}

type ChecklistSnapshot = {
  tripStopId: string;
  checklistItems: MobileVisitDetail["checklistItems"];
};

export async function loadVisitChecklistSnapshot(scope: string, visitId: string) {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ checklist: string }>(
    "SELECT checklist FROM visit_checklist_snapshots WHERE scope = ? AND visit_id = ?",
    scope,
    visitId
  );
  return row ? (JSON.parse(row.checklist) as ChecklistSnapshot) : null;
}

export async function saveVisitChecklistSnapshot(
  scope: string,
  detail: MobileVisitDetail
) {
  const db = await getDatabase();
  const snapshot: ChecklistSnapshot = {
    tripStopId: detail.visit.tripStopId,
    checklistItems: detail.checklistItems,
  };
  await db.runAsync(
    "INSERT OR REPLACE INTO visit_checklist_snapshots (scope, visit_id, checklist) VALUES (?, ?, ?)",
    scope,
    detail.visit.id,
    JSON.stringify(snapshot)
  );
}

export async function clearCompletedVisitSnapshots(
  scope: string,
  tripId: string,
  visitId: string
) {
  const db = await getDatabase();
  await db.runAsync(
    "DELETE FROM active_visit_snapshots WHERE scope = ? AND trip_id = ? AND visit_id = ?",
    scope,
    tripId,
    visitId
  );
  await db.runAsync(
    "DELETE FROM visit_checklist_snapshots WHERE scope = ? AND visit_id = ?",
    scope,
    visitId
  );
}

async function noteDraftVisitId(scope: string, visitId: string) {
  const db = await getDatabase();
  const link = await db.getFirstAsync<{ local_id: string }>(
    "SELECT local_id FROM visit_ids WHERE scope = ? AND server_id = ? LIMIT 1",
    scope,
    visitId
  );
  return link?.local_id ?? visitId;
}

export async function loadVisitNoteDraft(scope: string, visitId: string) {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ notes: string }>(
    "SELECT notes FROM visit_note_drafts WHERE scope = ? AND visit_id = ?",
    scope,
    await noteDraftVisitId(scope, visitId)
  );
  return row?.notes ?? null;
}

export async function saveVisitNoteDraft(scope: string, visitId: string, notes: string) {
  const db = await getDatabase();
  await db.runAsync(
    "INSERT OR REPLACE INTO visit_note_drafts (scope, visit_id, notes) VALUES (?, ?, ?)",
    scope,
    await noteDraftVisitId(scope, visitId),
    notes
  );
}

export async function clearVisitNoteDraft(scope: string, visitId: string) {
  const db = await getDatabase();
  await db.runAsync(
    "DELETE FROM visit_note_drafts WHERE scope = ? AND visit_id = ?",
    scope,
    await noteDraftVisitId(scope, visitId)
  );
}

export async function saveTripSnapshot(scope: string, trip: MobileTrip) {
  await (
    await getDatabase()
  ).runAsync(
    "INSERT OR REPLACE INTO trip_snapshots (scope, trip_id, trip) VALUES (?, ?, ?)",
    scope,
    trip.id,
    JSON.stringify(trip)
  );
}

export async function loadTripSnapshot(scope: string, tripId: string) {
  const row = await (
    await getDatabase()
  ).getFirstAsync<{ trip: string }>(
    "SELECT trip FROM trip_snapshots WHERE scope = ? AND trip_id = ?",
    scope,
    tripId
  );
  return row ? (JSON.parse(row.trip) as MobileTrip) : null;
}

export interface TripFormDraft {
  fields: { title: string; purpose: string; startDate: string; endDate: string };
  stops: string[];
}

export async function loadTripFormDraft(scope: string): Promise<TripFormDraft | null> {
  const row = await (
    await getDatabase()
  ).getFirstAsync<{ draft: string }>(
    "SELECT draft FROM trip_form_drafts WHERE scope = ?",
    scope
  );
  return row ? (JSON.parse(row.draft) as TripFormDraft) : null;
}

export async function saveTripFormDraft(scope: string, draft: TripFormDraft) {
  await (
    await getDatabase()
  ).runAsync(
    "INSERT OR REPLACE INTO trip_form_drafts (scope, draft) VALUES (?, ?)",
    scope,
    JSON.stringify(draft)
  );
}

export async function clearTripFormDraft(scope: string) {
  await (
    await getDatabase()
  ).runAsync("DELETE FROM trip_form_drafts WHERE scope = ?", scope);
}
