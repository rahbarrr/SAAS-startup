import { afterEach, expect, it, vi } from "vitest";
import { GET } from "../dashboard/mobile-app/android/route";

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  from: vi.fn(),
  sign: vi.fn(),
}));

vi.mock("@/lib/auth/workspace-context", () => ({
  requireActiveWorkspace: mocks.workspace,
}));
vi.mock("@/lib/supabase/server", () => ({
  createAdminServerSupabaseClient: () => ({
    storage: { from: mocks.from.mockReturnValue({ createSignedUrl: mocks.sign }) },
  }),
}));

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
