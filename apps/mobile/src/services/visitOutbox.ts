import NetInfo from "@react-native-community/netinfo";
import { fetch as expoFetch } from "expo/fetch";
import { getPendingEvidence, removePendingEvidence } from "./pendingEvidence";
import {
  MobileConnectionError,
  MobileRequestError,
  type FieldTrackMobileApiClient,
  type MobileChecklistItem,
} from "./api";
import {
  clearCompletedVisitSnapshots,
  clearVisitNoteDraft,
  getDatabase,
  saveActiveVisitSnapshot,
  saveVisitChecklistSnapshot,
} from "./visitDrafts";

export function tripSubmissionOperationId(tripId: string) {
  return `submit-trip:${tripId}`;
}

export type VisitOperation =
  | { kind: "submit-trip"; expectedUpdatedAt: string }
  | {
      kind: "unplanned-stop";
      stop: {
        stopId: string;
        name: string;
        category: "customer" | "hotel" | "restaurant" | "transport" | "other";
        reason: string;
        deviceRecordedAt: string;
      };
    }
  | {
      kind: "manual-visit";
      stopId: string;
      note: string;
      deviceRecordedAt: string;
    }
  | { kind: "journey-milestone"; milestone: "departure" | "arrival" }
  | {
      kind: "check-in";
      allowStaleLocationReview?: boolean;
      locationFailure?: string;
      params: Parameters<FieldTrackMobileApiClient["manualCheckIn"]>[0];
    }
  | {
      kind: "check-out";
      params: Parameters<FieldTrackMobileApiClient["manualCheckOut"]>[0];
    }
  | {
      kind: "checklist";
      params: Parameters<FieldTrackMobileApiClient["saveChecklistAnswer"]>;
    }
  | {
      kind: "pdf" | "evidence";
      unplannedStopId?: string;
      fileType?: "application/pdf" | "image/jpeg";
      visitId: string;
      filename: string;
      fileSize: number;
      storagePath?: string;
    };

export interface VisitOutboxRow {
  created_at: number;
  id: string;
  trip_id: string;
  payload: string;
  attempts: number;
  next_attempt: number;
  failure: string | null;
}

const running = new Map<string, Promise<void>>();
const paused = new Set<string>();
const listeners = new Set<
  (completedTripId?: string, completedOperationId?: string) => void
>();

export function outboxScope(client: FieldTrackMobileApiClient, userId: string) {
  return JSON.stringify([client.getBaseUrl(), client.getOrgId(), userId]);
}

export function subscribeToVisitOutbox(
  listener: (completedTripId?: string, completedOperationId?: string) => void
) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(completedTripId?: string, completedOperationId?: string) {
  listeners.forEach((listener) => listener(completedTripId, completedOperationId));
}

export async function listVisitOperations(scope: string) {
  return (await getDatabase()).getAllAsync<VisitOutboxRow>(
    "SELECT * FROM visit_outbox WHERE scope = ? ORDER BY rowid",
    scope
  );
}

export async function loadQueuedChecklistAnswers(scope: string, tripId: string) {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ payload: string; created_at: number }>(
    "SELECT payload, created_at FROM visit_outbox WHERE scope = ? AND trip_id = ? AND failure IS NULL AND json_extract(payload, '$.kind') = 'checklist' ORDER BY rowid",
    scope,
    tripId
  );
  return rows.map((row) => {
    const operation = JSON.parse(row.payload) as Extract<
      VisitOperation,
      { kind: "checklist" }
    >;
    const [visitId, item, value] = operation.params;
    return {
      visitId,
      questionKey: item.questionKey,
      answerType: item.answerType,
      value,
      createdAt: row.created_at,
    };
  });
}

export function requiredChecklistComplete(
  items: readonly Pick<MobileChecklistItem, "required" | "completedAt">[] | null
) {
  return items !== null && items.every((item) => !item.required || Boolean(item.completedAt));
}

export function restoreQueuedChecklistAnswers(
  items: MobileChecklistItem[],
  queued: Awaited<ReturnType<typeof loadQueuedChecklistAnswers>>,
  visitId: string,
  localVisitId: string
) {
  const latest = new Map(
    queued
      .filter((row) => row.visitId === visitId || row.visitId === localVisitId)
      .map((row) => [row.questionKey, row])
  );
  return items.map((item) => {
    const saved = latest.get(item.questionKey);
    if (!saved || saved.answerType !== item.answerType) return item;
    return {
      ...item,
      answerValue: saved.value,
      completedAt:
        saved.value !== null && saved.value !== ""
          ? new Date(saved.createdAt).toISOString()
          : null,
    };
  });
}

export async function queueVisitOperation(
  scope: string,
  id: string,
  tripId: string,
  operation: VisitOperation
) {
  const db = await getDatabase();
  if (paused.has(scope)) throw new Error("Visit sync is paused.");
  await db.runAsync(
    "INSERT OR IGNORE INTO visit_outbox (scope, id, trip_id, payload, created_at) VALUES (?, ?, ?, ?, ?)",
    scope,
    id,
    tripId,
    JSON.stringify(operation),
    Date.now()
  );
  notify();
}

export async function retryVisitOperation(scope: string, id: string) {
  await (
    await getDatabase()
  ).runAsync(
    "UPDATE visit_outbox SET attempts = 0, next_attempt = 0, failure = NULL WHERE scope = ? AND id = ? AND failure IS NOT NULL",
    scope,
    id
  );
  notify();
}

const legacyCheckInLocationCodes = new Map([
  ["A device location is required to check in.", "LOCATION_UNAVAILABLE"],
  [
    "The location reading is stale or has an invalid timestamp. Get a fresh GPS reading.",
    "LOCATION_STALE",
  ],
  [
    "GPS accuracy must be 50 metres or better. Get a fresh GPS reading.",
    "LOCATION_INACCURATE",
  ],
  [
    "You are outside this store’s geofence. Move closer and get a fresh GPS reading.",
    "LOCATION_OUTSIDE_GEOFENCE",
  ],
  [
    "This store has no enabled geofence. Contact your workspace administrator.",
    "GEOFENCE_UNAVAILABLE",
  ],
]);
const supportedLocationCodes = new Set(legacyCheckInLocationCodes.values());

function locationFailureCode(error: unknown) {
  if (!(error instanceof MobileRequestError) || error.status !== 400) return undefined;
  return error.locationCode ?? legacyCheckInLocationCodes.get(error.message);
}

export function canRecoverUnverifiedCheckIn(row: VisitOutboxRow) {
  if (!row.id.startsWith("checkin:") || !row.failure) return false;
  const operation = JSON.parse(row.payload) as VisitOperation;
  if (operation.kind !== "check-in" || !operation.allowStaleLocationReview) return false;
  const code = operation.locationFailure ?? legacyCheckInLocationCodes.get(row.failure);
  return code !== undefined && supportedLocationCodes.has(code);
}

export async function recoverUnverifiedCheckIn(
  scope: string,
  row: VisitOutboxRow,
  reason: string
) {
  const note = reason.trim();
  if (!canRecoverUnverifiedCheckIn(row) || note.length < 3 || note.length > 1000)
    throw new Error("Enter a reason of 3 to 1000 characters for this check-in.");
  const operation = JSON.parse(row.payload) as Extract<
    VisitOperation,
    { kind: "check-in" }
  >;
  const result = await (
    await getDatabase()
  ).runAsync(
    "UPDATE visit_outbox SET payload = ?, attempts = 0, next_attempt = 0, failure = NULL WHERE scope = ? AND id = ? AND payload = ? AND failure = ?",
    JSON.stringify({
      kind: "manual-visit",
      stopId: operation.params.tripStopId,
      note,
      deviceRecordedAt:
        operation.params.deviceRecordedAt ?? new Date(row.created_at).toISOString(),
    } satisfies VisitOperation),
    scope,
    row.id,
    row.payload,
    row.failure
  );
  if (result.changes !== 1)
    throw new Error("The saved check-in changed. Refresh and try again.");
  notify();
}

export async function discardFailedVisitOperation(scope: string, id: string) {
  const row = await (
    await getDatabase()
  ).getFirstAsync<VisitOutboxRow>(
    "DELETE FROM visit_outbox WHERE scope = ? AND id = ? AND failure IS NOT NULL RETURNING *",
    scope,
    id
  );
  if (
    row &&
    ["pdf", "evidence"].includes((JSON.parse(row.payload) as VisitOperation).kind)
  ) {
    removePendingEvidence(id);
  }
  notify();
}

export function resumeVisitSync(scope: string) {
  paused.delete(scope);
}

export async function pauseVisitSync(scope: string) {
  paused.add(scope);
  await running.get(scope)?.catch(() => {});
}

export function visitRetryDelay(error: unknown, attempts: number): number | null {
  const status = error instanceof MobileRequestError ? error.status : undefined;
  // Reconnection can race a session refresh after the transport retry budget is spent.
  if (attempts >= 5 && status !== 401 && !(error instanceof MobileConnectionError)) return null;
  if (status !== undefined && status < 500 && ![401, 408, 429].includes(status))
    return null;
  return Math.min(2_000 * 2 ** Math.min(attempts - 1, 5), 60_000);
}

export function syncVisitOperations(
  scope: string,
  client: FieldTrackMobileApiClient
): Promise<void> {
  const existing = running.get(scope);
  if (existing) return existing;
  const task = drainVisitOperations(scope, client).finally(() => running.delete(scope));
  running.set(scope, task);
  return task;
}

async function resolveVisitId(scope: string, id: string) {
  if (!id.startsWith("local:")) return id;
  const db = await getDatabase();
  const match = await db.getFirstAsync<{ server_id: string }>(
    "SELECT server_id FROM visit_ids WHERE scope = ? AND local_id = ?",
    scope,
    id
  );
  if (!match) throw new MobileRequestError("Check-in must sync before this action.", 409);
  return match.server_id;
}

async function drainVisitOperations(scope: string, client: FieldTrackMobileApiClient) {
  if (paused.has(scope)) return;
  const connection = await NetInfo.fetch();
  // Android can reach a private FieldTrack server even when its public
  // internet probe fails. The server acknowledgement determines success.
  if (connection.isConnected === false) return;
  const db = await getDatabase();
  const connectionFailure = new MobileConnectionError().message;
  const operations = (await listVisitOperations(scope)).map((row) => ({
    row,
    operation: JSON.parse(row.payload) as VisitOperation,
  }));
  // A submission waiting on evidence must never run ahead of a later upload.
  const ordered = [
    ...operations.filter(({ operation }) => operation.kind !== "submit-trip"),
    ...operations.filter(({ operation }) => operation.kind === "submit-trip"),
  ];
  const blockedTrips = new Set<string>();
  for (const { row, operation } of ordered) {
    if (paused.has(scope)) return;
    if (blockedTrips.has(row.trip_id)) continue;
    if ((row.failure && row.failure !== connectionFailure) || row.next_attempt > Date.now()) {
      blockedTrips.add(row.trip_id);
      continue;
    }
    try {
      switch (operation.kind) {
        case "submit-trip": {
          // Reconcile a previous success if its response was lost.
          const { trip } = await client.getTripReview(row.trip_id);
          if (trip.status === "submitted_for_review" || trip.status === "closed") break;
          await client.runAssignedTripAction(row.trip_id, {
            action: "submit",
            expectedUpdatedAt: operation.expectedUpdatedAt,
          });
          break;
        }
        case "unplanned-stop":
          await client.runAssignedTripAction(row.trip_id, {
            action: "capture_unplanned_stop",
            ...operation.stop,
          });
          break;
        case "journey-milestone":
          await client.recordJourneyMilestone(row.trip_id, operation.milestone);
          break;
        case "manual-visit":
        case "check-in": {
          const stopId =
            operation.kind === "manual-visit"
              ? operation.stopId
              : operation.params.tripStopId;
          const recordForReview = async (
            note: string,
            deviceRecordedAt: string,
            key: string
          ) => {
            const visit = await client.runAssignedTripAction<{ id: string }>(
              row.trip_id,
              {
                action: "manual_visit",
                stopId,
                note,
                deviceRecordedAt,
                idempotencyKey: key,
              }
            );
            return { visitId: visit.id, detail: await client.getVisit(visit.id) };
          };
          let result: Awaited<ReturnType<FieldTrackMobileApiClient["manualCheckIn"]>>;
          if (operation.kind === "manual-visit") {
            result = await recordForReview(
              operation.note,
              operation.deviceRecordedAt,
              row.id
            );
          } else {
            try {
              result = await client.manualCheckIn(operation.params);
            } catch (error) {
              if (
                !operation.allowStaleLocationReview ||
                !operation.params.deviceRecordedAt ||
                !operation.params.idempotencyKey ||
                locationFailureCode(error) !== "LOCATION_STALE"
              )
                throw error;

              const recordedAt = Date.parse(operation.params.deviceRecordedAt);
              if (!Number.isFinite(recordedAt) || recordedAt >= Date.now() - 60_000)
                throw error;
              result = await recordForReview(
                "Offline check-in. The location reading expired before synchronization.",
                operation.params.deviceRecordedAt,
                operation.params.idempotencyKey
              );
            }
          }
          const { visitId, detail } = result;
          await db.runAsync(
            "INSERT OR REPLACE INTO visit_ids (scope, local_id, server_id) VALUES (?, ?, ?)",
            scope,
            `local:${stopId}`,
            visitId
          );
          if (detail?.visit.status === "in_progress") {
            await saveVisitChecklistSnapshot(scope, detail);
            await saveActiveVisitSnapshot(scope, row.trip_id, detail.visit);
          }
          break;
        }
        case "check-out": {
          const visitId = await resolveVisitId(scope, operation.params.visitId);
          await client.manualCheckOut({ ...operation.params, visitId });
          await clearCompletedVisitSnapshots(scope, row.trip_id, visitId);
          await clearVisitNoteDraft(scope, operation.params.visitId);
          break;
        }
        case "checklist": {
          const [id, question, answer] = operation.params;
          const visitId = await resolveVisitId(scope, id);
          let item = question;
          if (visitId !== id) {
            const visit = await client.getVisit(visitId);
            const actual = visit.checklistItems.find(
              (entry) => entry.questionKey === question.questionKey
            );
            if (!actual || actual.answerType !== question.answerType)
              throw new MobileRequestError(
                "Checklist has changed. Review this visit online.",
                409
              );
            item = actual;
          }
          const detail = await client.saveChecklistAnswer(visitId, item, answer);
          await saveVisitChecklistSnapshot(scope, detail);
          break;
        }
        case "pdf":
        case "evidence": {
          const fileType = operation.fileType ?? "application/pdf";
          if (operation.unplannedStopId) {
            const input = {
              evidenceId: row.id,
              fileType,
              caption: operation.filename.slice(0, 500),
              confirm: false,
            };
            const ticket = await client.saveUnplannedStopEvidence(
              row.trip_id,
              operation.unplannedStopId,
              input
            );
            if (!ticket.confirmed) {
              const file = getPendingEvidence(row.id);
              if (!ticket.signedUploadUrl || !file.exists)
                throw new MobileRequestError(
                  "The queued evidence cannot be uploaded.",
                  422
                );
              const response = await expoFetch(ticket.signedUploadUrl, {
                method: "PUT",
                headers: { "Content-Type": fileType },
                body: file,
              });
              if (!response.ok)
                throw new MobileRequestError(
                  "Evidence storage upload failed.",
                  response.status
                );
              await client.saveUnplannedStopEvidence(
                row.trip_id,
                operation.unplannedStopId,
                {
                  ...input,
                  confirm: true,
                }
              );
            }
            try {
              removePendingEvidence(row.id);
            } catch {
              /* Sign-out clears remaining local files. */
            }
            break;
          }
          const visitId = await resolveVisitId(scope, operation.visitId);
          let path = operation.storagePath;
          if (!path) {
            const file = getPendingEvidence(row.id);
            if (!file.exists)
              throw new MobileRequestError(
                "The queued evidence is missing from this device.",
                422
              );
            const ticket = await client.requestEvidenceUpload(
              visitId,
              operation.fileSize,
              operation.filename,
              fileType
            );
            const response = await expoFetch(ticket.signedUploadUrl, {
              method: "PUT",
              headers: { "Content-Type": fileType },
              body: file,
            }).catch(() => {
              throw new MobileConnectionError();
            });
            if (!response.ok)
              throw new MobileRequestError(
                "Evidence storage upload failed.",
                response.status
              );
            path = ticket.storagePath;
            await db.runAsync(
              "UPDATE visit_outbox SET payload = ? WHERE scope = ? AND id = ?",
              JSON.stringify({ ...operation, storagePath: path }),
              scope,
              row.id
            );
          }
          await client.confirmEvidenceUpload(visitId, {
            fileType,
            storagePath: path,
            fileSize: operation.fileSize,
            caption: operation.filename.slice(0, 500),
            idempotencyKey: row.id,
          });
          try {
            removePendingEvidence(row.id);
          } catch {
            /* Sign-out clears remaining local files. */
          }
          break;
        }
      }
    } catch (cause) {
      const attempts = row.attempts + 1;
      const waitingForEvidence =
        operation.kind === "submit-trip" &&
        cause instanceof MobileRequestError &&
        cause.status === 409 &&
        cause.message === "Complete all stops and synchronize their evidence first";
      const delay =
        waitingForEvidence && attempts < 5
          ? Math.min(2_000 * 2 ** (attempts - 1), 60_000)
          : visitRetryDelay(cause, attempts);
      const code = operation.kind === "check-in" ? locationFailureCode(cause) : undefined;
      const payload =
        operation.kind === "check-in"
          ? JSON.stringify({ ...operation, locationFailure: code })
          : null;
      await db.runAsync(
        "UPDATE visit_outbox SET attempts = ?, next_attempt = ?, failure = ?, payload = coalesce(?, payload) WHERE scope = ? AND id = ?",
        attempts,
        delay === null ? 0 : Date.now() + delay,
        delay === null
          ? cause instanceof Error
            ? cause.message
            : "Visit sync failed."
          : null,
        payload,
        scope,
        row.id
      );
      notify();
      if (delay === null && !paused.has(scope)) {
        await import("./workspacePush")
          .then(({ notifyBlockedSync }) => notifyBlockedSync(scope, client.getBaseUrl()))
          .catch(() => {});
      }
      blockedTrips.add(row.trip_id);
      continue;
    }
    await db.runAsync(
      "DELETE FROM visit_outbox WHERE scope = ? AND id = ?",
      scope,
      row.id
    );
    notify(row.trip_id, row.id);
  }
}
