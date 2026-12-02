const assert = require("node:assert/strict");
const { readFileSync, mkdirSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const [base, accountFile, evidence] = process.argv.slice(2);
const orgId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const otherOrgId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const storeId = "40000000-0000-4000-8000-000000000002";

async function run() {
  assert.ok(
    base && accountFile && evidence,
    "Provide local origin, fixture accounts and output directory."
  );
  assert.match(
    base,
    /^http:\/\/127\.0\.0\.1:\d+$/,
    "Use only the disposable local stack."
  );
  const accounts = JSON.parse(readFileSync(accountFile, "utf8"));
  const browser = await chromium.launch({ channel: "chrome" });
  mkdirSync(evidence, { recursive: true });
  const api = base + "/api/orgs/" + orgId;
  const sessions = {};
  try {
    for (const role of ["employee", "manager", "admin"]) {
      const context = await browser.newContext({
        permissions: ["geolocation"],
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      try {
        await page.goto(base + "/login");
        await page.getByLabel("Work Email").fill(accounts[role].email);
        await page.getByLabel("Password", { exact: true }).fill(accounts[role].password);
        await page.getByRole("button", { name: "Sign In to Workspace" }).click();
        await page.waitForURL("**/dashboard");
      } catch {
        throw new Error("Local fixture sign-in failed for " + role);
      }
      sessions[role] = { context, page };
      for (const width of [320, 375, 390, 430]) {
        await page.setViewportSize({ width, height: 844 });
        const geometry = await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          const lastNav = document.querySelector(".mobile-bottom-nav");
          const content = document.querySelector(".app-content");
          return {
            clearance:
              lastNav.getBoundingClientRect().top -
              (content.getBoundingClientRect().bottom -
                parseFloat(getComputedStyle(content).paddingBottom)),
            overflow: document.documentElement.scrollWidth > innerWidth,
          };
        });
        assert.ok(geometry.clearance >= 0 && !geometry.overflow, role + " at " + width);
      }
    }
    console.log(
      "PASS signed-in dashboard bottom navigation clearance at 320, 375, 390 and 430 px for all three roles."
    );

    const employee = sessions.employee;
    const manager = sessions.manager;
    const admin = sessions.admin;
    const { page } = employee;
    await page.setViewportSize({ width: 1440, height: 1000 });
    const requests = employee.context.request;
    const today = new Date().toISOString().slice(0, 10);
    const draft = await requests.post(api + "/trips", {
      data: {
        title: "Intercity merchandising visit",
        purpose: "Review seasonal displays",
        startDate: today,
        endDate: today,
        startLocation: "Milwaukee",
        destinationCity: "Chicago",
        stops: [{ storeId, sequenceNumber: 1 }],
      },
    });
    assert.equal(draft.status(), 201);
    const created = (await draft.json()).data;
    const tripId = created.trip?.id ?? created.id;
    const tripApi = api + "/trips/" + tripId;
    const milestone = tripApi + "/milestones";
    const post = (context, kind) => context.request.post(milestone, { data: { kind } });
    assert.equal((await post(employee.context, "departure")).status(), 400);
    assert.ok((await requests.post(tripApi + "/submit", { data: {} })).ok());
    assert.ok(
      (
        await manager.context.request.post(tripApi + "/decision", {
          data: { decision: "approved" },
        })
      ).ok()
    );
    assert.equal((await post(employee.context, "arrival")).status(), 400);
    for (const role of [manager, admin]) {
      assert.equal((await post(role.context, "departure")).status(), 403);
    }
    assert.equal(
      (
        await requests.post(milestone.replace(orgId, otherOrgId), {
          data: { kind: "departure" },
        })
      ).status(),
      403
    );
    const anonymous = await browser.newContext();
    assert.equal((await post(anonymous, "departure")).status(), 401);
    await anonymous.close();
    await page.goto(base + "/trips/" + tripId);
    await page.getByRole("button", { name: "Report departure", exact: true }).click();
    await page.getByText("Departure · Milwaukee", { exact: true }).waitFor();
    const departure = await post(employee.context, "departure");
    assert.equal(departure.status(), 200);
    const savedDeparture = (await departure.json()).data;
    await page.getByRole("button", { name: "Report arrival", exact: true }).click();
    await page.getByText("Arrival · Chicago", { exact: true }).waitFor();
    let detail = (await (await requests.get(tripApi)).json()).data;
    assert.equal(detail.journeyMilestones.length, 2);
    assert.equal(detail.journeyMilestones[0].id, savedDeparture.id);
    assert.deepEqual(
      detail.journeyMilestones.map((row) => row.source),
      ["self_reported", "self_reported"]
    );
    assert.ok(
      detail.journeyMilestones.every((row) => row.actorUserId === detail.trip.ownerUserId)
    );

    const checkIn = page.getByRole("button", { name: "Check In", exact: true });
    await employee.context.setGeolocation({ latitude: 0, longitude: 0, accuracy: 5 });
    const outside = page.waitForResponse(
      (response) =>
        response.url() === api + "/visits" && response.request().method() === "POST"
    );
    await checkIn.click();
    assert.equal((await outside).status(), 400);
    detail = (await (await requests.get(tripApi)).json()).data;
    assert.equal(detail.journeyMilestones.length, 2);
    const store = (await (await requests.get(api + "/stores/" + storeId)).json()).data;
    const { latitude, longitude } = store.store ?? store;
    await employee.context.setGeolocation({ latitude, longitude, accuracy: 5 });
    const inside = page.waitForResponse(
      (response) =>
        response.url() === api + "/visits" && response.request().method() === "POST"
    );
    await checkIn.click();
    const accepted = await inside;
    assert.equal(accepted.status(), 201);
    const visit = (await accepted.json()).data.visit;
    assert.equal(visit.verificationStatus, "verified");
    await page.waitForURL("**/visits/" + visit.id);
    await page.goto(base + "/trips/" + tripId);
    await page.getByText("Verified at destination store", { exact: true }).waitFor();
    for (const role of [employee, manager, admin]) {
      const result = (await (await role.context.request.get(tripApi)).json()).data;
      assert.equal(result.journeyMilestones.length, 3);
      const verified = result.journeyMilestones.find(
        (row) => row.source === "verified_store_check_in"
      );
      assert.equal(
        new Date(verified.occurredAt).getTime(),
        new Date(visit.checkedInAt).getTime()
      );
      assert.equal(verified.actorUserId, result.trip.ownerUserId);
    }
    for (const theme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.waitForFunction(
        (value) => document.documentElement.dataset.theme === value,
        theme
      );
      await page.screenshot({
        path: path.join(evidence, "employee-trip-milestones-" + theme + ".png"),
        fullPage: true,
      });
    }
    console.log(
      "PASS authorized journey actions, attribution, idempotency, authorized reads, out-of-fence rejection and verified arrival timestamp."
    );
    console.log("Synthetic itinerary available for Android QA.");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
