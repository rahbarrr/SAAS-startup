const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const { readFileSync, mkdirSync } = require("node:fs");
const path = require("node:path");

const base = process.env.QA_BASE_URL || "http://127.0.0.1:3102";
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/, "Use the local test stack.");
const orgA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const orgB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const trip = (suffix) => `50000000-0000-4000-8000-00000000000${suffix}`;
const visit = "70000000-0000-4000-8000-000000000001";
const routes = {
  dashboard: "/dashboard",
  trips: "/trips",
  "trip-details": "/trips/" + trip(4),
  "trip-edit": "/trips/" + trip(1) + "/edit",
  "trip-create": "/trips/new",
  visits: "/visits",
  "visit-details": "/visits/" + visit,
  stores: "/stores",
  "store-details": "/stores/40000000-0000-4000-8000-000000000002",
  approvals: "/approvals",
  team: "/team",
  reports: "/reports",
  notifications: "/notifications",
  settings: "/settings",
  audit: "/audit",
  "ai-insights": "/ai-insights",
};
const roles = {
  employee: [
    "dashboard",
    "trips",
    "trip-details",
    "trip-edit",
    "trip-create",
    "visits",
    "visit-details",
    "stores",
    "store-details",
    "notifications",
    "settings",
  ],
  manager: [
    "dashboard",
    "trips",
    "trip-details",
    "trip-create",
    "visits",
    "visit-details",
    "stores",
    "store-details",
    "approvals",
    "team",
    "reports",
    "notifications",
    "settings",
  ],
  admin: Object.keys(routes).filter((name) => name !== "trip-edit"),
};
const evidence = path.resolve(
  process.env.QA_EVIDENCE_DIR || "docs/redesign-evidence/authenticated"
);
mkdirSync(evidence, { recursive: true });

async function signIn(context, account) {
  const page = await context.newPage();
  try {
    await page.goto(base + "/login");
    await page.getByLabel("Work Email").fill(account.email);
    await page.getByLabel("Password", { exact: true }).fill(account.password);
    await page.getByRole("button", { name: "Sign In to Workspace" }).click();
    await page.waitForURL("**/dashboard", { timeout: 30_000 });
    await page.getByRole("heading", { level: 1 }).first().waitFor();
    return page;
  } catch (error) {
    // A failed Playwright action can otherwise print fixture credentials.
    await page.close();
    throw new Error("Could not sign in to the local FieldTrack workspace", {
      cause: error.name,
    });
  }
}

async function assertDenied(context, url) {
  const response = await context.request.get(base + url);
  assert.ok(
    [401, 403, 404].includes(response.status()),
    `${url} returned ${response.status()}`
  );
}

async function capture(page, role, name) {
  const result = await page.goto(base + routes[name]);
  assert.ok(result.ok(), `${role} ${routes[name]} returned ${result.status()}`);
  assert.equal(
    new URL(page.url()).pathname,
    routes[name],
    `${role} ${name} unexpectedly redirected`
  );
  const main = page.getByRole("main");
  await main.waitFor();
  const label = (
    await main
      .getByRole("heading", { level: 1 })
      .first()
      .textContent({ timeout: 4_000 })
      .catch(() => "")
  )?.trim();
  if (name === "reports" && role !== "employee") {
    await page.getByRole("button", { name: "YTD", exact: true }).click();
    await page
      .getByRole("heading", { name: "Visit activity" })
      .waitFor({ timeout: 15_000 });
  }
  const errors = await main.getByRole("heading").allTextContents();
  assert.equal(
    errors.some((item) =>
      /failed to load|report unavailable|trip not found|visit not found|store not found/i.test(
        item
      )
    ),
    false,
    `${role} ${name} rendered an error: ${errors.join(", ")}`
  );
  if (process.env.QA_CONTROLS === "1") {
    const controls = await page
      .locator(
        'a[href],button,input:not([type=hidden]),select,textarea,summary,[role="tab"],[role="switch"],[role="button"]'
      )
      .evaluateAll((nodes) =>
        nodes
          .filter(
            (node) =>
              node.getClientRects().length &&
              getComputedStyle(node).visibility !== "hidden"
          )
          .map((node) => ({
            type: node.getAttribute("role") || node.type || node.tagName.toLowerCase(),
            label:
              node.getAttribute("aria-label") ||
              Array.from(node.labels || [], (el) => el.textContent.trim()).join(" ") ||
              node.innerText?.trim() ||
              node.title ||
              node.placeholder ||
              "",
            disabled: node.matches(":disabled,[aria-disabled=true]"),
            destination: node.pathname || undefined,
            expected:
              node instanceof HTMLAnchorElement
                ? "Open the linked destination"
                : node.disabled || node.getAttribute("aria-disabled") === "true"
                  ? "Remain unavailable in this state"
                  : "Perform the action or accept the value described by the label",
            actual: "Rendered in this page state",
            result: "Discovered. Action requires a separate workflow assertion",
          }))
      );
    console.log("CONTROLS " + JSON.stringify({ role, screen: name, controls }));
  }
  await page.screenshot({
    path: path.join(evidence, `${role}-${name}-desktop.jpg`),
    fullPage: true,
  });
  console.log(`${role} ${name}: ${label || "(no page heading)"}`);
  if (process.env.QA_ACCEPTANCE === "1") {
    const overflow = [];
    for (const [width, label] of [
      [320, null],
      [390, "mobile"],
      [768, "tablet"],
    ]) {
      await page.setViewportSize({ width, height: 900 });
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
        overflow.push(width);
      if (label)
        await page.screenshot({
          path: path.join(evidence, `${role}-${name}-${label}.jpg`),
          fullPage: true,
        });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    if (process.env.QA_AXE_PATH)
      await page.addScriptTag({ path: process.env.QA_AXE_PATH });
    for (const theme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.waitForFunction(
        (theme) => document.documentElement.dataset.theme === theme,
        theme
      );
      if (theme === "dark") {
        await page.screenshot({
          path: path.join(evidence, `${role}-${name}-dark.jpg`),
          fullPage: true,
        });
      }
      if (process.env.QA_AXE_PATH) {
        const violations = await page.evaluate(async () =>
          (
            await window.axe.run({
              runOnly: {
                type: "tag",
                values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
              },
            })
          ).violations.map(({ id, nodes }) => [
            id,
            nodes.map(({ target }) => target.join(" ")),
          ])
        );
        console.log("AXE " + JSON.stringify({ role, name, theme, violations }));
      }
    }
    await page.emulateMedia({ colorScheme: "light" });
    assert.deepEqual(overflow, [], `${role} ${name} page overflow`);
  }
}

async function exerciseWorkflows(browser, accounts) {
  const employee = await browser.newContext();
  const manager = await browser.newContext();
  const other = await browser.newContext();
  try {
    const employeePage = await signIn(employee, accounts.employee);
    const managerPage = await signIn(manager, accounts.manager);
    await signIn(other, accounts.otherManager);
    const otherTrip = await other.request.get(
      base + `/api/orgs/${orgB}/trips/${trip(5)}`
    );
    assert.equal(
      otherTrip.status(),
      200,
      "The other organization can see its own fixture"
    );
    await assertDenied(other, `/api/orgs/${orgA}/trips/${trip(4)}`);

    const tripsApi = base + `/api/orgs/${orgA}/trips`;
    const title = `QA grocery display review ${Date.now()}`;
    const startDate = new Date().toISOString().slice(0, 10);
    const draft = {
      title,
      purpose: "Check seasonal grocery displays",
      startDate,
      endDate: startDate,
      startLocation: "Chicago office",
      destinationCity: "Chicago",
      stops: [{ storeId: "40000000-0000-4000-8000-000000000002", sequenceNumber: 1 }],
    };
    const invalid = await employee.request.post(tripsApi, {
      data: { ...draft, endDate: "2000-01-01" },
    });
    assert.equal(invalid.status(), 400);
    const created = await employee.request.post(tripsApi, { data: draft });
    assert.equal(created.status(), 201);
    const createdBody = (await created.json()).data;
    const id = createdBody.trip?.id ?? createdBody.id;
    assert.ok(id);
    const submitted = await employee.request.post(`${tripsApi}/${id}/submit`, {
      data: {},
    });
    assert.ok(submitted.ok(), "The employee can submit the new draft");

    const selfApproval = await manager.request.post(`${tripsApi}/${trip(3)}/decision`, {
      data: { decision: "approved" },
    });
    assert.ok(
      [403, 409].includes(selfApproval.status()),
      "Manager self-approval is denied"
    );

    await managerPage.goto(base + "/approvals");
    await managerPage.getByRole("searchbox").fill(title);
    await managerPage.getByRole("button", { name: "Approve Trip", exact: true }).click();
    await managerPage
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm approved" })
      .click();
    await managerPage.getByRole("dialog").waitFor({ state: "hidden" });
    const reviewed = await employee.request.get(`${tripsApi}/${id}`);
    assert.equal((await reviewed.json()).data.trip.status, "approved");

    const active = await employee.request.get(
      base + `/api/orgs/${orgA}/visits?status=in_progress`
    );
    assert.equal(active.status(), 200);
    const [activeVisit] = (await active.json()).data;
    assert.ok(activeVisit, "Evidence upload requires an active QA visit.");
    await employeePage.goto(base + "/visits/" + activeVisit.id);
    const evidenceApi = base + `/api/orgs/${orgA}/visits/${activeVisit.id}/evidence`;
    const invalidEvidence = await employee.request.post(evidenceApi, {
      data: { fileType: "text/html", fileSize: 10, originalFileName: "invalid.html" },
    });
    assert.equal(invalidEvidence.status(), 400);
    await employeePage.waitForLoadState("networkidle");
    await employeePage
      .locator('input[type="file"]:not([capture])')
      .setInputFiles("docs/references/visit-mobile.png");
    const [confirmation] = await Promise.all([
      employeePage.waitForResponse(
        (response) =>
          response.url() === evidenceApi + "?action=confirm" &&
          response.request().method() === "POST"
      ),
      employeePage.getByRole("button", { name: "Upload Evidence", exact: true }).click(),
    ]);
    assert.equal(confirmation.status(), 201);
    const evidenceItem = (await confirmation.json()).data;
    const evidenceUrl = `/api/orgs/${orgA}/visits/${activeVisit.id}/evidence?evidenceId=${evidenceItem.id}`;
    await assertDenied(other, evidenceUrl);
    const download = await manager.request.get(base + evidenceUrl);
    assert.equal(download.status(), 200);
    const signed = new URL((await download.json()).data.signedDownloadUrl);
    assert.ok(["127.0.0.1", "localhost"].includes(signed.hostname));
    assert.equal((await manager.request.get(signed.toString())).status(), 200);
    console.log(
      "Trip validation, submission, review dialog, self-approval denial, and private evidence upload/download verified."
    );
  } finally {
    await Promise.all([employee.close(), manager.close(), other.close()]);
  }
}

async function exerciseCheckIn(browser, accounts) {
  const context = await browser.newContext({ permissions: ["geolocation"] });
  try {
    const page = await signIn(context, accounts.employee);
    const api = base + "/api/orgs/" + orgA;
    const trips = (
      await (await context.request.get(api + "/trips?status=approved")).json()
    ).data;
    const trip = trips.find((t) => t.title.startsWith("QA grocery display review"));
    assert.ok(trip, "An approved QA grocery display review fixture is required");
    const detail = (await (await context.request.get(api + "/trips/" + trip.id)).json())
      .data;
    const stop = detail.stops[0];
    const store = (
      await (await context.request.get(api + "/stores/" + stop.storeId)).json()
    ).data;
    const event = {
      tripId: trip.id,
      tripStopId: stop.id,
      storeId: stop.storeId,
      eventType: "geofence_entry",
      clientEventId: crypto.randomUUID(),
      latitude: 0,
      longitude: 0,
      accuracyMeters: 5,
      geofenceRadiusMeters: 1000,
      deviceRecordedAt: new Date().toISOString(),
    };
    for (const expected of ["rejected", "duplicate"]) {
      const response = await context.request.post(api + "/visits/geofence-event", {
        data: event,
      });
      const payload = await response.json();
      assert.equal(payload.data?.status, expected, JSON.stringify(payload.error));
      assert.equal(payload.data.success, false);
    }
    console.log("PASS automatic outside rejection and rejected idempotent replay");
    await page.goto(base + "/trips/" + trip.id);
    const checkIn = page.getByRole("button", { name: "Check In", exact: true });
    const submit = async (coords) => {
      await context.setGeolocation(coords);
      const result = page.waitForResponse(
        (r) => r.url() === api + "/visits" && r.request().method() === "POST"
      );
      await checkIn.click();
      return await result;
    };
    const outside = await submit({ latitude: 0, longitude: 0, accuracy: 5 });
    assert.equal(outside.status(), 400);
    await page
      .getByText(/You are outside this store/)
      .first()
      .waitFor();
    console.log("PASS signed-in web Check In displays outside rejection");
    const coords = store.store ?? store;
    const inside = await submit({
      latitude: coords.latitude,
      longitude: coords.longitude,
      accuracy: 5,
    });
    assert.equal(inside.ok(), true, JSON.stringify((await inside.json()).error));
    const visit = (await inside.json()).data.visit;
    assert.equal(visit.verificationStatus, "verified");
    assert.equal(visit.geofenceRadiusMeters, 150);
    await page.waitForURL(base + "/visits/" + visit.id);
    console.log("PASS signed-in web Check In opens server-verified visit");
    await verifyVisitTimer(page, visit);
  } finally {
    await context.close();
  }
}

async function verifyVisitTimer(page, visit) {
  const elapsed = page.locator('time[datetime^="PT"]');
  await elapsed.waitFor();
  const original = await elapsed.getAttribute("datetime");
  await page.waitForFunction(
    (prior) =>
      document.querySelector('time[datetime^="PT"]')?.getAttribute("datetime") !== prior,
    original
  );
  const displayed = Number((await elapsed.getAttribute("datetime")).slice(2, -1));
  const expected = Math.floor((Date.now() - Date.parse(visit.checkedInAt)) / 1000);
  assert.ok(Math.abs(displayed - expected) < 3);
  await page.reload();
  await elapsed.waitFor();
  assert.ok(Number((await elapsed.getAttribute("datetime")).slice(2, -1)) >= displayed);
  console.log(
    "PASS web visit timer uses the accepted check-in timestamp and resumes after reload"
  );
}

async function exerciseActiveTimer(browser, accounts) {
  const context = await browser.newContext();
  try {
    const page = await signIn(context, accounts.employee);
    const api = base + "/api/orgs/" + orgA;
    const response = await context.request.get(api + "/visits?status=in_progress");
    assert.equal(response.status(), 200);
    const [visit] = (await response.json()).data;
    assert.ok(visit, "An active QA visit is required");
    await page.goto(base + "/visits/" + visit.id);
    await verifyVisitTimer(page, visit);
  } finally {
    await context.close();
  }
}

async function exerciseAccessibility(browser, accounts) {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  try {
    const page = await signIn(context, accounts.manager);
    await page.goto(base + "/approvals");
    const approve = page
      .getByRole("button", { name: "Approve Trip", exact: true })
      .first();
    await approve.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    if (process.env.QA_ACCEPTANCE === "1") {
      await page.screenshot({
        path: path.join(evidence, "manager-approvals-keyboard-dialog.jpg"),
      });
    }
    if (process.env.QA_AXE_PATH) {
      await page.addScriptTag({ path: process.env.QA_AXE_PATH });
      const violations = await page.evaluate(async () =>
        (
          await window.axe.run({
            runOnly: {
              type: "tag",
              values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
            },
          })
        ).violations.map((violation) => violation.id)
      );
      assert.deepEqual(violations, [], "Approval dialog accessibility scan");
      console.log("PASS manager approval dialog axe scan");
    }
    assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement)));
    await page.keyboard.press("Shift+Tab");
    assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement)));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await approve.evaluate((el) => document.activeElement === el));
    console.log(
      "PASS manager keyboard approval dialog opens, traps focus, closes on Escape, and restores focus"
    );

    await page.goto(base + "/reports");
    await page.getByRole("button", { name: "YTD", exact: true }).click();
    const summary = page.getByText("View activity data", { exact: true });
    await summary.focus();
    await page.keyboard.press("Enter");
    const region = page.getByRole("region", { name: "Weekly visit data" });
    const table = region.getByRole("table", {
      name: "Same counts shown in the visit activity chart",
    });
    await table.waitFor();
    assert.ok(await table.getByRole("columnheader", { name: "Week of" }).isVisible());
    assert.equal(
      await page.evaluate(
        () => window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ),
      true
    );
    console.log(
      "PASS report chart alternative opens by keyboard and exposes a named table and headers; reduced-motion preference active"
    );
  } finally {
    await context.close();
  }
}

async function main() {
  const workdir = process.argv[2];
  if (!workdir?.startsWith("/tmp/fieldtrack-supabase."))
    throw new Error("Provide a local stack directory.");
  const accounts = JSON.parse(readFileSync(path.join(workdir, "accounts.json"), "utf8"));
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (const [role, screens] of Object.entries(roles)) {
      if (process.env.QA_WORKFLOWS_ONLY === "1") break;
      if (process.env.QA_ROLE && role !== process.env.QA_ROLE) continue;
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
        reducedMotion: "reduce",
      });
      const page = await signIn(context, accounts[role]);
      if (process.env.QA_KEYBOARD === "1") {
        await page.goto(base + "/dashboard");
        await page.keyboard.press("Tab");
        const skip = page.getByRole("link", { name: "Skip to main content" });
        assert.ok(
          await skip.evaluate(
            (link) =>
              document.activeElement === link &&
              getComputedStyle(link).outlineStyle !== "none"
          )
        );
        await page.keyboard.press("Enter");
        assert.ok(
          await page
            .locator("#main-content")
            .evaluate((main) => document.activeElement === main)
        );
        console.log(`PASS ${role} keyboard skip link focus and main landmark activation`);
      }

      if (role !== "admin")
        await assertDenied(context, `/api/orgs/${orgB}/trips/${trip(5)}`);
      if (role === "employee") {
        await assertDenied(context, `/api/orgs/${orgA}/trips/${trip(3)}`);
        await assertDenied(context, `/api/orgs/${orgA}/approvals`);
        await assertDenied(context, `/api/orgs/${orgA}/reports`);
      }
      if (role === "manager") {
        const report = await context.request.get(
          base + `/api/orgs/${orgA}/reports?range=ytd`
        );
        assert.equal(report.status(), 200);
        const { data } = await report.json();
        assert.ok(data.rows.length > 0);
        assert.equal(
          data.weeklyVisitsTrend.reduce((sum, row) => sum + row.target, 0),
          data.rows.length
        );
        assert.ok(data.rows.every((row) => row.tripId !== trip(5)));
        const csv = await context.request.get(
          base + `/api/orgs/${orgA}/reports/export?range=ytd`
        );
        assert.equal(csv.status(), 200);
        assert.match(csv.headers()["content-type"], /text\/csv/);
        assert.doesNotMatch(await csv.text(), /Beta Austin shelf survey/);
      }
      const failures = [];
      for (const name of screens) {
        try {
          await capture(page, role, name);
          if (name === "settings" && role === "admin") {
            await page
              .getByRole("button", { name: "Subscription & Billing", exact: true })
              .click();
            await page
              .getByRole("button", { name: "Refresh Status", exact: true })
              .waitFor();
            await page.screenshot({
              path: path.join(evidence, "admin-billing-desktop.jpg"),
              fullPage: true,
            });
          }
        } catch (error) {
          failures.push(name);
          console.error(`FAIL ${role} ${name}: ${error.message.split("\n")[0]}`);
        }
      }
      await context.close();
      if (failures.length) process.exitCode = 1;
    }
    if (process.env.QA_INTERACTIONS === "1")
      await exerciseAccessibility(browser, accounts);
    if (process.env.QA_ACTIVE_TIMER === "1") await exerciseActiveTimer(browser, accounts);
    if (process.env.QA_CHECKIN === "1") await exerciseCheckIn(browser, accounts);
    if (process.env.QA_WORKFLOWS === "1") await exerciseWorkflows(browser, accounts);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
