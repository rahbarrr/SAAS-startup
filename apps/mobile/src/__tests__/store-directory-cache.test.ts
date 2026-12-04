import { describe, expect, it, vi } from "vitest";
import type { FieldTrackMobileApiClient } from "../services/api";

const database = vi.hoisted(() => ({
  execAsync: vi.fn(),
  runAsync: vi.fn(),
  getFirstAsync: vi.fn(),
}));
vi.mock("expo-sqlite", () => ({ openDatabaseAsync: async () => database }));

import {
  clearStoreDirectory,
  createDirectoryScope,
  readStoreDirectory,
  refreshStoreDirectory,
  readHistory,
  saveHistory,
  readWorkspaceSnapshot,
  saveWorkspaceSnapshot,
} from "../services/storeDirectoryCache";

const page = { items: [], nextCursor: null };

describe("Android store directory cache", () => {
  it("scopes reads to the account and workspace and expires old snapshots", async () => {
    const scope = createDirectoryScope("https://fieldtrack.example", "workspace", "user");
    const other = createDirectoryScope("https://fieldtrack.example", "other", "user");
    expect(scope.key).not.toBe(other.key);
    expect(scope.key).not.toBe(
      createDirectoryScope("https://fieldtrack.example", "workspace", "someone").key
    );

    database.getFirstAsync
      .mockResolvedValueOnce({ payload: JSON.stringify(page), updated_at: Date.now() })
      .mockResolvedValueOnce({ payload: JSON.stringify(page), updated_at: 0 });
    expect(await readStoreDirectory(scope)).toEqual(page);
    expect(database.getFirstAsync).toHaveBeenLastCalledWith(
      expect.any(String),
      scope.key
    );
    expect(await readStoreDirectory(scope)).toBeNull();
  });

  it("deduplicates refreshes and prevents an in-flight request from repopulating a cleared scope", async () => {
    const scope = createDirectoryScope("https://fieldtrack.example", "workspace", "user");
    let deliver!: (value: typeof page) => void;
    const response = new Promise<typeof page>((resolve) => {
      deliver = resolve;
    });
    const listStoresPage = vi.fn(() => response);
    const client = { listStoresPage } as unknown as FieldTrackMobileApiClient;
    const first = refreshStoreDirectory(scope, client);
    expect(refreshStoreDirectory(scope, client)).toBe(first);
    expect(listStoresPage).toHaveBeenCalledTimes(1);

    await clearStoreDirectory(scope);
    deliver(page);
    expect(await first).toEqual(page);
    expect(await readStoreDirectory(scope)).toBeNull();
    expect(database.runAsync).toHaveBeenLastCalledWith(
      expect.stringContaining("DELETE"),
      scope.key
    );
    expect(database.runAsync).not.toHaveBeenCalledWith(
      expect.stringContaining("INSERT"),
      scope.key,
      expect.any(String),
      expect.any(Number)
    );
  });
});

it("prevents a late visit history response from writing after account cleanup", async () => {
  const scope = createDirectoryScope("https://example.test", "org", "employee");
  await saveHistory(scope, page);
  expect(database.runAsync).toHaveBeenLastCalledWith(
    expect.stringContaining("INSERT OR REPLACE INTO visit_history_cache"),
    scope.key,
    JSON.stringify(page),
    expect.any(Number)
  );
  await clearStoreDirectory(scope);
  const before = database.runAsync.mock.calls.length;
  await saveHistory(scope, page);
  expect(database.runAsync.mock.calls).toHaveLength(before);
  database.getFirstAsync.mockResolvedValueOnce({ payload: JSON.stringify(page) });
  expect(await readHistory(scope)).toBeNull();
});

it("keeps workspace snapshots scoped to the account and resource and stops late writes after cleanup", async () => {
  const scope = createDirectoryScope("https://example.test", "org", "manager");
  const resource = "dashboard:manager";
  const value = { completedVisits: 7 };

  await saveWorkspaceSnapshot(scope, resource, value);
  expect(database.runAsync).toHaveBeenLastCalledWith(
    expect.stringContaining("INSERT OR REPLACE INTO workspace_read_cache"),
    scope.key,
    resource,
    JSON.stringify(value),
    expect.any(Number)
  );
  database.getFirstAsync.mockResolvedValueOnce({ payload: JSON.stringify(value) });
  expect(await readWorkspaceSnapshot(scope, resource)).toEqual(value);
  expect(database.getFirstAsync).toHaveBeenLastCalledWith(
    expect.stringContaining("updated_at > ?"),
    scope.key,
    resource,
    expect.any(Number)
  );
  await clearStoreDirectory(scope);
  const calls = database.runAsync.mock.calls.length;
  await saveWorkspaceSnapshot(scope, resource, value);
  expect(await readWorkspaceSnapshot(scope, resource)).toBeNull();
  expect(database.runAsync).toHaveBeenCalledTimes(calls);
});
