import { afterEach, expect, it, vi } from "vitest";
import { GET } from "../dashboard/mobile-app/android/route";

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  from: vi.fn(),
  sign: vi.fn(),
  blob: vi.fn(),
}));

vi.mock("@/lib/auth/workspace-context", () => ({
  requireActiveWorkspace: mocks.workspace,
}));
vi.mock("@/lib/supabase/server", () => ({
  createAdminServerSupabaseClient: () => ({
    storage: { from: mocks.from.mockReturnValue({ createSignedUrl: mocks.sign }) },
  }),
}));

vi.mock("@vercel/blob", () => ({ get: mocks.blob }));

afterEach(() => vi.unstubAllEnvs());

it("requires a workspace before reaching private storage", async () => {
  vi.stubEnv("FIELDTRACK_ANDROID_DOWNLOAD_ENABLED", "true");
  mocks.workspace.mockRejectedValueOnce(new Error("Sign in required"));
  await expect(GET()).rejects.toThrow("Sign in required");
  expect(mocks.from).not.toHaveBeenCalled();
});

it("returns 404 while the build is unavailable", async () => {
  vi.stubEnv("FIELDTRACK_ANDROID_DOWNLOAD_ENABLED", "false");
  expect((await GET()).status).toBe(404);
  expect(mocks.from).not.toHaveBeenCalled();
});

it("redirects a workspace member to a short-lived attachment URL", async () => {
  vi.stubEnv("FIELDTRACK_ANDROID_DOWNLOAD_ENABLED", "true");
  const signedUrl = "https://example.test/android?token=test";
  mocks.sign.mockResolvedValueOnce({ data: { signedUrl } });
  const response = await GET();
  expect(response.status).toBe(303);
  expect(response.headers.get("Location")).toBe(signedUrl);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(mocks.from).toHaveBeenCalledWith("mobile-builds");
  expect(mocks.sign).toHaveBeenCalledWith("FieldTrack-Android-842ff5d.apk", 60, {
    download: "FieldTrack-Android-842ff5d.apk",
  });
});

it("reports temporary unavailability when storage cannot sign the APK", async () => {
  vi.stubEnv("FIELDTRACK_ANDROID_DOWNLOAD_ENABLED", "true");
  mocks.sign.mockResolvedValueOnce({ error: new Error("Storage unavailable") });
  expect((await GET()).status).toBe(503);
});

it("signs the configured release APK", async () => {
  vi.stubEnv("FIELDTRACK_ANDROID_DOWNLOAD_ENABLED", "true");
  const filename = "FieldTrack-Android-e800356-release.apk";
  vi.stubEnv("FIELDTRACK_ANDROID_APK_FILENAME", filename);
  mocks.sign.mockResolvedValueOnce({
    data: { signedUrl: "https://example.test/android" },
  });
  expect((await GET()).status).toBe(303);
  expect(mocks.sign).toHaveBeenCalledWith(filename, 60, { download: filename });
});

it("refuses to sign a configured path outside the release filename format", async () => {
  vi.stubEnv("FIELDTRACK_ANDROID_DOWNLOAD_ENABLED", "true");
  vi.stubEnv("FIELDTRACK_ANDROID_APK_FILENAME", "../private-file.apk");
  expect((await GET()).status).toBe(503);
  expect(mocks.from).not.toHaveBeenCalled();
});

it("streams a private Blob APK as an uncached attachment after verifying workspace access", async () => {
  const filename = "FieldTrack-Android-259c1ae-release.apk";
  vi.stubEnv("FIELDTRACK_ANDROID_DOWNLOAD_ENABLED", "true");
  vi.stubEnv("FIELDTRACK_ANDROID_APK_FILENAME", filename);
  vi.stubEnv("FIELDTRACK_ANDROID_APK_STORAGE", "vercel");
  mocks.workspace.mockRejectedValueOnce(new Error("Sign in required"));
  await expect(GET()).rejects.toThrow("Sign in required");
  expect(mocks.blob).not.toHaveBeenCalled();

  mocks.blob.mockResolvedValueOnce({
    statusCode: 200,
    stream: new Response("apk").body,
    blob: { size: 3 },
  });
  const result = await GET();
  expect(mocks.blob).toHaveBeenCalledWith(filename, { access: "private" });
  expect(result.status).toBe(200);
  expect(result.headers.get("Content-Disposition")).toBe(
    `attachment; filename="${filename}"`
  );
  expect(result.headers.get("Cache-Control")).toBe("private, no-store, no-transform");
  expect(result.headers.get("Content-Length")).toBe("3");
  expect(await result.text()).toBe("apk");
});

it("rejects a private APK whose byte length cannot be verified", async () => {
  vi.stubEnv("FIELDTRACK_ANDROID_DOWNLOAD_ENABLED", "true");
  vi.stubEnv("FIELDTRACK_ANDROID_APK_STORAGE", "vercel");
  mocks.blob.mockResolvedValueOnce({ statusCode: 200, blob: { size: 0 } });
  expect((await GET()).status).toBe(503);
});
