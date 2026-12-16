import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { browser, refreshOrganizations } = vi.hoisted(() => ({
  browser: vi.fn(),
  refreshOrganizations: vi.fn(),
}));
vi.mock("expo-web-browser", () => ({ openAuthSessionAsync: browser }));
vi.mock("expo-crypto", () => ({
  getRandomBytesAsync: async () => new Uint8Array(32),
  CryptoDigestAlgorithm: { SHA256: "SHA256" },
  CryptoEncoding: { BASE64: "base64" },
  digestStringAsync: async () => "challenge",
}));
vi.mock("../services/auth", () => ({ MobileAuthService: { refreshOrganizations } }));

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

it("uses the HTTPS callback and exchanges the returned code with the original verifier", async () => {
  browser.mockResolvedValue({
    type: "success",
    url: "fieldtrack://auth/callback?code=google-code",
  });
  vi.mocked(fetch).mockResolvedValue(Response.json({
    access_token: "access", refresh_token: "refresh", user: { id: "user" },
  }));
  refreshOrganizations.mockResolvedValue({ activeOrgId: "workspace" });

  const { googleSignIn } = await import("../services/googleSignIn");
  expect(await googleSignIn(backend)).toEqual({ activeOrgId: "workspace" });
  if (!browser.mock.lastCall) throw new Error("Sign-in browser did not open");
    const [authorizeUrl, appRedirect] = browser.mock.lastCall;
  const authorization = new URL(authorizeUrl);
  expect(authorization.searchParams.get("provider")).toBe("google");
  expect(authorization.searchParams.get("redirect_to")).toBe(
    "https://fieldtrack.example/auth/callback?next=%2Fmobile-google-return"
  );
  expect(appRedirect).toBe("fieldtrack://auth/callback");
  expect(fetch).toHaveBeenCalledWith("https://auth.example/auth/v1/token?grant_type=pkce",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ auth_code: "google-code", code_verifier: "0".repeat(64) }),
    })
  );
  expect(refreshOrganizations).toHaveBeenCalledWith(expect.objectContaining({
    baseUrl: backend, accessToken: "access", refreshToken: "refresh",
  }));
});
