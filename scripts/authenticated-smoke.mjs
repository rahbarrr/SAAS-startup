import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";

const app = "http://127.0.0.1:3000";
const backend = "http://127.0.0.1:54321";
assert.equal(process.env.NEXT_PUBLIC_APP_URL, app);
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, backend);
const temp = process.env.RUNNER_TEMP;
const local = JSON.parse(
  await readFile(join(temp, "local-supabase.json"), "utf8"),
);
assert.equal(local.API_URL, backend);
assert.ok(local.SERVICE_ROLE_KEY);
const fixture = createClient(backend, local.SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const { chromium } = createRequire(join(temp, "browser", "package.json"))(
  "playwright-core",
);

async function account(role) {
  const email = role + "-" + randomUUID() + "@example.test";
  const password = "T!" + randomUUID();
  const { data, error } = await fixture.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  return { id: data.user.id, email, password };
}

async function request(path, status, token, body) {
  const response = await fetch(app + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    headers: {
      ...(token && { Authorization: "Bearer " + token }),
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(
    response.status,
    status,
    path + " returned " + response.status + " " + (result.error?.code ?? ""),
  );
  return result.data;
}

async function login(user) {
  const data = await request("/api/auth/login", 200, null, {
    email: user.email,
    password: user.password,
  });
  assert.equal(data.user.id, user.id);
  assert.ok(data.accessToken);
  return data.accessToken;
}

const admin = await account("admin");
const employee = await account("employee");
const adminToken = await login(admin);
const org = await request("/api/orgs", 201, adminToken, {
  name: "Retail field test",
  slug: "retail-" + randomUUID(),
  industry: "Retail",
  companySize: "1-10",
  country: "India",
});
const membership = await fixture.from("organization_members").insert({
  organization_id: org.id,
  user_id: employee.id,
  role: "field_employee",
  status: "active",
});
if (membership.error) throw new Error(membership.error.message);
const employeeToken = await login(employee);
const stores = await request(
  "/api/orgs/" + org.id + "/stores",
  200,
  employeeToken,
);
assert.ok(Array.isArray(stores));
await request("/api/orgs/" + org.id + "/audit", 403, employeeToken);
console.log(
  "Mobile password sign-in, organization creation, store access and audit permissions passed.",
);

const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const [user, heading, width] of [
    [admin, "Operations dashboard", 1280],
    [employee, "My field dashboard", 390],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.goto(app + "/login");
    await page.locator('input[type="email"]').fill(user.email);
    await page.locator('input[type="password"]').fill(user.password);
    await page.locator('form button[type="submit"]').click();
    await page.getByRole("heading", { name: heading, exact: true }).waitFor();
    assert.equal(
      await page
        .getByText("Dashboard data unavailable", { exact: true })
        .count(),
      0,
    );
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await page.goto(app + "/audit");
    await page
      .getByText(
        user === admin
          ? "Enterprise Audit Trail & Governance"
          : "Audit Logs Restricted to Organization Administrators",
        { exact: true },
      )
      .first()
      .waitFor();
    await page.close();
  }
  console.log(
    "Admin desktop and employee mobile-width dashboard and audit views passed.",
  );
} finally {
  await browser.close();
}
