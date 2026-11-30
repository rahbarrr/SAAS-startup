import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ bucket: vi.fn(), create: vi.fn(), upload: vi.fn(), write: vi.fn(), encrypt: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ storage: {
  getBucket: mocks.bucket, createBucket: mocks.create,
  from: () => ({ createSignedUploadUrl: mocks.upload }),
} }) }));
vi.mock("node:fs/promises", () => ({ writeFile: mocks.write }));
vi.mock("node:crypto", async (original) => ({ ...await original<typeof import("node:crypto")>(), publicEncrypt: mocks.encrypt }));
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks();
  vi.stubEnv("RELEASE_MODE", "authorize-upload");
  vi.stubEnv("SUPABASE_ACCESS_TOKEN", "test-management-token");
  vi.stubEnv("UPLOAD_PUBLIC_KEY", "test-public-key");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [{ name: "service_role", api_key: "test-service-key" }] }));
  vi.spyOn(console, "log").mockImplementation(() => {});
  mocks.bucket.mockResolvedValue({ data: { public: false } });
  mocks.upload.mockResolvedValue({ data: { token: "single-object-token" } });
  mocks.encrypt.mockReturnValue(Buffer.from("encrypted-grant"));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const scriptPath = "./android-storage-release.mjs";
const run = () => import(scriptPath);
it("exports only an encrypted fixed-object upload grant", async () => {
  await run();
  expect(mocks.upload).toHaveBeenCalledWith("FieldTrack-Android-842ff5d.apk", { upsert: false });
  expect(mocks.encrypt).toHaveBeenCalledWith({ key: "test-public-key", oaepHash: "sha256" }, Buffer.from("single-object-token"));
  expect(mocks.write).toHaveBeenCalledWith("android-upload-grant.enc", Buffer.from("encrypted-grant"));
});
it("refuses public storage", async () => {
  mocks.bucket.mockResolvedValue({ data: { public: true } });
  await expect(run()).rejects.toThrow("Download bucket must remain private");
  expect(mocks.upload).not.toHaveBeenCalled();
});
it("stops when production authorization fails", async () => {
  vi.mocked(fetch).mockResolvedValue({ ok: false, status: 403 } as Response);
  await expect(run()).rejects.toThrow("Project authorization failed (403)");
  expect(mocks.bucket).not.toHaveBeenCalled();
});
it("creates a private bucket only when it is missing", async () => {
  mocks.bucket.mockResolvedValueOnce({ error: { status: 404 } });
  mocks.create.mockResolvedValue({ data: {} });
  await run();
  expect(mocks.create).toHaveBeenCalledWith("mobile-builds", { public: false });
});
