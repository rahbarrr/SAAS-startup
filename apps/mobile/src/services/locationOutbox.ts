import { getDatabase } from "./visitDrafts";
import { MobileRequestError, type FieldTrackMobileApiClient } from "./api";

type Scope = { baseUrl: string; orgId: string; userId: string; tripId: string; sessionId: string };
type Sample = Parameters<FieldTrackMobileApiClient["sendLocationEvent"]>[0];
type Row = { id: string; payload: string };
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING = 500;
const MAX_PER_DRAIN = 20;
const running = new Map<string, Promise<boolean>>();

function key(scope: Scope): string {
  return JSON.stringify([scope.baseUrl, scope.orgId, scope.userId, scope.tripId, scope.sessionId]);
}

async function database() {
  const db = await getDatabase();
  await db.execAsync(`CREATE TABLE IF NOT EXISTS location_outbox (
    scope TEXT NOT NULL, id TEXT NOT NULL, captured_at INTEGER NOT NULL,
    payload TEXT NOT NULL, PRIMARY KEY (scope, id)
  )`);
  await db.runAsync("DELETE FROM location_outbox WHERE captured_at < ?", Date.now() - MAX_AGE_MS);
  return db;
}

export async function enqueueLocationSample(scope: Scope, sample: Sample) {
  const captured = Date.parse(sample.recordedAt ?? "");
  if (sample.tripId !== scope.tripId || !Number.isFinite(captured) ||
      captured < Date.now() - MAX_AGE_MS || captured > Date.now() + 60_000) return;
  const db = await database();
  const scopeKey = key(scope);
  await db.runAsync("INSERT OR IGNORE INTO location_outbox (scope,id,captured_at,payload) VALUES (?,?,?,?)",
    scopeKey, sample.recordedAt!, captured, JSON.stringify(sample));
  await db.runAsync(`DELETE FROM location_outbox WHERE scope = ? AND id NOT IN
    (SELECT id FROM location_outbox WHERE scope = ? ORDER BY captured_at DESC LIMIT ?)`,
    scopeKey, scopeKey, MAX_PENDING);
}

export async function clearLocationSamples(scope: Scope) {
  await (await database()).runAsync("DELETE FROM location_outbox WHERE scope = ?", key(scope));
}

export function drainLocationSamples(
  scope: Scope, client: FieldTrackMobileApiClient, authorized: () => Promise<boolean>
): Promise<boolean> {
  const scopeKey = key(scope);
  const existing = running.get(scopeKey);
  if (existing) return existing;
  const task = (async () => {
    const db = await database();
    const rows = await db.getAllAsync<Row>(
      "SELECT id,payload FROM location_outbox WHERE scope = ? ORDER BY captured_at LIMIT ?",
      scopeKey, MAX_PER_DRAIN
    );
    for (const row of rows) {
      if (!(await authorized())) return true;
      try {
        await client.sendLocationEvent(JSON.parse(row.payload) as Sample);
      } catch (error) {
        if (!(error instanceof MobileRequestError) || error.status !== 400 && error.status !== 422)
          throw error;
        // Invalid samples must not permanently block more recent valid readings.
      }
      await db.runAsync("DELETE FROM location_outbox WHERE scope = ? AND id = ?", scopeKey, row.id);
    }
    const remaining = await db.getFirstAsync<{ count: number }>(
      "SELECT COUNT(*) AS count FROM location_outbox WHERE scope = ?", scopeKey
    );
    return (remaining?.count ?? 0) > 0;
  })().finally(() => running.delete(scopeKey));
  running.set(scopeKey, task);
  return task;
}
