import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("EAS release environment", () => {
  it.each([
    ["development-android", "", 0],
    ["preview", "", 1],
    ["preview", "http://staging.fieldtrack.test", 1],
    ["preview", "https://fieldtrack-staging.example.com", 1],
    ["preview", "https://10.0.0.5", 1],
    ["production", "https://private:secret@host.test", 1],
    ["production", "https://fieldtrack.test/api", 0],
  ])("validates the configured backend for %s", (profile, baseUrl, expectedStatus) => {
    const result = spawnSync(process.execPath, ["scripts/check-release-env.cjs"], {
      env: {
        ...process.env,
        EXPO_PUBLIC_SUPABASE_URL: "",
        EXPO_PUBLIC_SUPABASE_ANON_KEY: "",
        EAS_BUILD_PROFILE: profile,
        EXPO_PUBLIC_API_BASE_URL: baseUrl,
      },
      encoding: "utf8",
    });
    expect(result.status).toBe(expectedStatus);
    expect(result.stderr).not.toContain("secret@");
  });
});

it("accepts client keys and rejects server keys before bundling", () => {
  const token = role => "header." + Buffer.from(JSON.stringify({ role })).toString("base64url") + ".signature";
  for (const [key, expected] of [
    ["sb_publishable_example", 0], [token("anon"), 0],
    ["sb_secret_example", 1], [token("service_role"), 1], ["", 1],
  ]) {
    const result = spawnSync(process.execPath, ["scripts/check-release-env.cjs"], {
      env: {
        ...process.env,
        EAS_BUILD_PROFILE: "production",
        EXPO_PUBLIC_API_BASE_URL: "https://fieldtrack.test",
        EXPO_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
        EXPO_PUBLIC_SUPABASE_ANON_KEY: key,
      },
      encoding: "utf8",
    });
    expect(result.status).toBe(expected);
    if (key) expect(result.stderr).not.toContain(key);
  }
});
