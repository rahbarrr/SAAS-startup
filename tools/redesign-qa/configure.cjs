const { createClient } = require("@supabase/supabase-js");
const { randomBytes } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const fixtureUsers = [
  ["admin", "10000000-0000-4000-8000-000000000001", "alice.admin@acme.local"],
  ["manager", "10000000-0000-4000-8000-000000000002", "marcus.manager@acme.local"],
  ["employee", "10000000-0000-4000-8000-000000000003", "fiona.field@acme.local"],
  ["otherManager", "10000000-0000-4000-8000-000000000005", "brenda.manager@beta.local"],
];

async function main() {
  const workdir = process.argv[2];
  if (!workdir?.startsWith("/tmp/fieldtrack-supabase.")) {
    throw new Error("Provide a disposable FieldTrack stack directory.");
  }
  const status = JSON.parse(readFileSync(join(workdir, "status.json"), "utf8"));
  const api = new URL(status.API_URL);
  if (
    api.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(api.hostname) ||
    api.port !== "55421"
  ) {
    throw new Error(
      "Only the isolated FieldTrack loopback API on port 55421 is accepted."
    );
  }

  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(api.origin, status.SERVICE_ROLE_KEY, options);
  const accounts = {};
  for (const [role, id, email] of fixtureUsers) {
    const password = randomBytes(18).toString("base64url");
    const { data, error } = await admin.auth.admin.updateUserById(id, {
      password,
      email_confirm: true,
    });
    if (error || data.user.email !== email)
      throw new Error(
        `Unable to prepare the ${role} account: ${error?.code ?? "unexpected account"}`
      );
    const auth = createClient(api.origin, status.ANON_KEY, options);
    const result = await auth.auth.signInWithPassword({ email, password });
    if (result.error || result.data.user.id !== id)
      throw new Error(
        `The ${role} password sign-in failed: ${result.error?.code ?? "unexpected account"}`
      );
    accounts[role] = { email, password };
  }
  writeFileSync(join(workdir, "accounts.json"), JSON.stringify(accounts), {
    mode: 0o600,
  });
  writeFileSync(
    join(workdir, "web.env"),
    [
      "APP_ENV=development",
      `NEXT_PUBLIC_SUPABASE_URL=${api.origin}`,
      `NEXT_PUBLIC_SUPABASE_ANON_KEY=${status.ANON_KEY}`,
      `SUPABASE_SERVICE_ROLE_KEY=${status.SERVICE_ROLE_KEY}`,
      "NEXT_PUBLIC_APP_URL=http://127.0.0.1:3102",
      "AI_REPORTS_ENABLED=false",
      "UPLOADS_ENABLED=true",
      "",
    ].join("\n"),
    { mode: 0o600 }
  );
  console.log(
    "Four disposable fixture accounts verified through Supabase password sign-in."
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
