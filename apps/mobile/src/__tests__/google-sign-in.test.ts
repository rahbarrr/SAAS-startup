import { afterEach, beforeEach, expect, it, vi } from "vitest";

const browser = vi.hoisted(() => vi.fn());
vi.mock("expo-web-browser", () => ({ openAuthSessionAsync: browser }));
vi.mock("expo-crypto", () => ({
  getRandomBytesAsync: async () => new Uint8Array(32),
  CryptoDigestAlgorithm: { SHA256: "SHA256" },
  CryptoEncoding: { BASE64: "base64" },
  digestStringAsync: async () => "challenge",
}));
vi.mock("../services/auth", () => ({ MobileAuthService: {} }));

const backend = "https://fieldtrack.example";
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("EXPO_PUBLIC_API_BASE_URL", backend);
  vi.stubEnv("EXPO_PUBLIC_SUPABASE_URL", "https://auth.example");
  vi.stubEnv("EXPO_PUBLIC_SUPABASE_ANON_KEY", "test-public-key");
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("treats denied consent as cancellation without exchanging a code", async () => {
  browser.mockResolvedValue({ type: "success", url: "fieldtrack://auth/callback?error=access_denied" });
  const { googleSignIn } = await import("../services/googleSignIn");
  expect(await googleSignIn(backend)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("rejects provider failures even when the callback contains a code", async () => {
  browser.mockResolvedValue({ type: "success", url: "fieldtrack://auth/callback?error=server_error&code=unused" });
  const { googleSignIn } = await import("../services/googleSignIn");
  await expect(googleSignIn(backend)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});
