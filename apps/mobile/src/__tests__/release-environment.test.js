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
        EAS_BUILD_PROFILE: profile,
        EXPO_PUBLIC_API_BASE_URL: baseUrl,
      },
      encoding: "utf8",
    });
    expect(result.status).toBe(expectedStatus);
    expect(result.stderr).not.toContain("secret@");
  });
});
