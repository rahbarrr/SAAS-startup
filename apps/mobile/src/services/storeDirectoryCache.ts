import type { FieldTrackMobileApiClient } from "./api";
import { getDatabase } from "./visitDrafts";

type StorePage = Awaited<ReturnType<FieldTrackMobileApiClient["listStoresPage"]>>;
const inFlight = new WeakMap<DirectoryScope, Promise<StorePage>>();
const inactiveScopes = new WeakSet<object>();
const offlineRetentionMs = 7 * 24 * 60 * 60 * 1000;
export type DirectoryScope = { readonly key: string };

export function createDirectoryScope(
  baseUrl: string,
  orgId: string,
  userId: string
): DirectoryScope {
  return { key: JSON.stringify([baseUrl, orgId, userId]) };
}

export async function readStoreDirectory(scope: DirectoryScope) {
  if (inactiveScopes.has(scope)) return null;
  const row = await (
    await getDatabase()
  ).getFirstAsync<{ payload: string; updated_at: number }>(
    "SELECT payload, updated_at FROM store_directory_cache WHERE scope = ?",
    scope.key
  );
  return !inactiveScopes.has(scope) &&
    row &&
    Date.now() - row.updated_at < offlineRetentionMs
    ? (JSON.parse(row.payload) as StorePage)
    : null;
}

export function refreshStoreDirectory(
  scope: DirectoryScope,
  client: FieldTrackMobileApiClient
) {
  const active = inFlight.get(scope);
  if (active) return active;
  const request = client
    .listStoresPage()
    .then(async (page) => {
      try {
        const db = await getDatabase();
        if (!inactiveScopes.has(scope) && inFlight.get(scope) === request)
          await db.runAsync(
            "INSERT OR REPLACE INTO store_directory_cache (scope, payload, updated_at) VALUES (?, ?, ?)",
            scope.key,
            JSON.stringify(page),
            Date.now()
          );
      } catch {
        // A cache write failure must not prevent viewing a successful server response.
      }
      return page;
    })
    .finally(() => {
      if (inFlight.get(scope) === request) inFlight.delete(scope);
    });
  inFlight.set(scope, request);
  return request;
}

export async function clearStoreDirectory(scope: DirectoryScope) {
  inactiveScopes.add(scope);
  inFlight.delete(scope);
  const db = await getDatabase();
  await db.runAsync("DELETE FROM workspace_read_cache WHERE scope = ?", scope.key);
  await db.runAsync("DELETE FROM visit_history_cache WHERE scope = ?", scope.key);
  await evictStoreDirectory(scope);
}

export async function evictStoreDirectory(scope: DirectoryScope) {
  inFlight.delete(scope);
  await (
    await getDatabase()
  ).runAsync("DELETE FROM store_directory_cache WHERE scope = ?", scope.key);
}

type HistoryPage = Awaited<ReturnType<FieldTrackMobileApiClient["listVisitsPage"]>>;
export async function readHistory(scope: DirectoryScope) {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ payload: string }>(
    "SELECT payload FROM visit_history_cache WHERE scope = ? AND updated_at > ?",
    scope.key,
    Date.now() - offlineRetentionMs
  );
  return row && !inactiveScopes.has(scope)
    ? (JSON.parse(row.payload) as HistoryPage)
    : null;
}
export async function saveHistory(scope: DirectoryScope, page: HistoryPage | null) {
  const db = await getDatabase();
  if (inactiveScopes.has(scope)) return;
  if (page)
    await db.runAsync(
      "INSERT OR REPLACE INTO visit_history_cache (scope,payload,updated_at) VALUES (?,?,?)",
      scope.key,
      JSON.stringify(page),
      Date.now()
    );
  else await db.runAsync("DELETE FROM visit_history_cache WHERE scope = ?", scope.key);
}

export async function readWorkspaceSnapshot<T>(scope: DirectoryScope, resource: string) {
  if (inactiveScopes.has(scope)) return null;
  const row = await (
    await getDatabase()
  ).getFirstAsync<{ payload: string }>(
    "SELECT payload FROM workspace_read_cache WHERE scope = ? AND resource = ? AND updated_at > ?",
    scope.key,
    resource,
    Date.now() - offlineRetentionMs
  );
  return row && !inactiveScopes.has(scope) ? (JSON.parse(row.payload) as T) : null;
}

export function operationsReportKey(admin: boolean, range: string, territory: string) {
  const key = `report:${admin ? "admin" : "manager"}:${range}`;
  return territory ? `${key}:${encodeURIComponent(territory)}` : key;
}

export async function clearOperationsReports(scope: DirectoryScope) {
  const db = await getDatabase();
  if (!inactiveScopes.has(scope)) {
    await db.runAsync(
      "DELETE FROM workspace_read_cache WHERE scope = ? AND resource LIKE 'report:%'",
      scope.key
    );
  }
}

export async function saveWorkspaceSnapshot<T>(
  scope: DirectoryScope,
  resource: string,
  data: T | null
) {
  const db = await getDatabase();
  if (inactiveScopes.has(scope)) return;
  if (data === null) {
    await db.runAsync(
      "DELETE FROM workspace_read_cache WHERE scope = ? AND resource = ?",
      scope.key,
      resource
    );
    return;
  }
  await db.runAsync(
    "INSERT OR REPLACE INTO workspace_read_cache (scope,resource,payload,updated_at) VALUES (?,?,?,?)",
    scope.key,
    resource,
    JSON.stringify(data),
    Date.now()
  );
}
