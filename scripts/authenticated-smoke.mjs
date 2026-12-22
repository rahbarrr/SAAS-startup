import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";

const app = "http://127.0.0.1:3000";
const backend = "http://127.0.0.1:54321";
assert.equal(process.env.NEXT_PUBLIC_APP_URL, app);
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, backend);
const temp = process.env.RUNNER_TEMP;
const local = JSON.parse(await readFile(join(temp, "local-supabase.json"), "utf8"));
assert.equal(local.API_URL, backend);
assert.ok(local.SERVICE_ROLE_KEY);
const fixture = createClient(backend, local.SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const { chromium } = createRequire(join(temp, "browser", "package.json"))(
  "playwright-core"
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

async function request(
  path,
  status,
  token,
  body,
  method = body ? "POST" : "GET",
  expectedLocationCode
) {
  const response = await fetch(app + path, {
    method,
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
    path + " returned " + response.status + " " + (result.error?.code ?? "")
  );
  if (expectedLocationCode)
    assert.equal(result.error?.details?.locationCode, expectedLocationCode, path);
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

const recoveryManifest = join(temp, "fieldtrack-restore-fixture.json");
if (process.argv[2] === "verify-restore") {
  const snapshot = JSON.parse(await readFile(recoveryManifest, "utf8"));
  const employeeToken = await login(snapshot.employee);
  const workspace = "/api/orgs/" + snapshot.orgId;
  await request(workspace + "/audit", 403, employeeToken);
  const visitPath = workspace + "/visits/" + snapshot.visitId;
  const detail = await request(visitPath, 200, employeeToken);
  assert.equal(detail.visit.status, "submitted");
  assert.equal(detail.evidence[0].id, snapshot.evidenceId);
  const storage = fixture.storage.from("visit-evidence");
  const bytes = await readFile(snapshot.backupFile);
  const upload = await storage.upload(snapshot.storagePath, bytes, {
    contentType: "image/png",
  });
  if (upload.error) throw upload.error;
  const { signedDownloadUrl } = await request(
    visitPath + "/evidence?evidenceId=" + snapshot.evidenceId,
    200,
    employeeToken
  );
  assert.equal(new URL(signedDownloadUrl).origin, backend);
  const response = await fetch(signedDownloadUrl, { redirect: "error" });
  assert.ok(response.ok);
  const restored = Buffer.from(await response.arrayBuffer());
  assert.equal(createHash("sha256").update(restored).digest("hex"), snapshot.sha256);
  console.log(
    "Recovered employee sign-in, visit, role restrictions and evidence in a fresh project."
  );
  process.exit(0);
}

const admin = await account("admin");
const employee = await account("employee");
const outsideAdmin = await account("outside-admin");
const adminToken = await login(admin);
const org = await request("/api/orgs", 201, adminToken, {
  name: "Retail field test",
  slug: "retail-" + randomUUID(),
  industry: "Retail",
  companySize: "1-10",
  country: "India",
});
const invitation = await request(
  "/api/orgs/" + org.id + "/invitations",
  201,
  adminToken,
  {
    email: employee.email,
    role: "field_employee",
    expiresInHours: 72,
  }
);
assert.equal(invitation.emailDelivery.delivered, false);
assert.ok(typeof invitation.inviteToken === "string");
const employeeToken = await login(employee);
const invitationPath = "/api/invitations/accept";
const invite = { token: invitation.inviteToken };
await request(invitationPath, 401, null, invite);
const outsideToken = await login(outsideAdmin);
await request(invitationPath, 403, outsideToken, invite);
const membership = await request(invitationPath, 200, employeeToken, invite);
assert.equal(membership.orgId, org.id);
assert.equal(membership.role, "field_employee");
await request(invitationPath, 400, employeeToken, invite);
console.log("The signed-in employee accepted the manual invitation link exactly once.");
const membersPath = "/api/orgs/" + org.id + "/members";
const firstMember = await request(membersPath + "?limit=1", 200, adminToken);
assert.deepEqual(
  firstMember.map((member) => member.userId),
  [employee.id]
);
const memberFilters = new URLSearchParams({
  limit: "1",
  search: admin.email,
  role: "admin",
});
const matching = await request(membersPath + "?" + memberFilters, 200, adminToken);
assert.deepEqual(
  matching.map((member) => member.userId),
  [admin.id]
);
memberFilters.set("role", "field_employee");
assert.deepEqual(await request(membersPath + "?" + memberFilters, 200, adminToken), []);
await request(membersPath + "?" + memberFilters, 403, outsideToken);
const stores = await request("/api/orgs/" + org.id + "/stores", 200, employeeToken);
assert.ok(Array.isArray(stores));
await request("/api/orgs/" + org.id + "/audit", 403, employeeToken);
console.log(
  "Mobile password sign-in, organization creation, store access and audit permissions passed."
);

const workspace = "/api/orgs/" + org.id;
const store = await request(workspace + "/stores", 201, adminToken, {
  name: "Pilot Store",
  addressLine1: "1 Main Road",
  region: "North",
  city: "Delhi",
  countryCode: "IN",
  latitude: 28.6,
  longitude: 77.2,
});
const storePath = workspace + "/stores/" + store.id;
await request(storePath, 403, employeeToken, { name: "Unauthorized edit" }, "PATCH");
const date = new Date().toISOString().slice(0, 10);
const draft = await request(workspace + "/trips", 201, employeeToken, {
  title: "Pilot store visit",
  purpose: "Inspect stock",
  startDate: date,
  endDate: date,
  startLocation: "Office",
  travelMode: "car",
  origin: { latitude: 28.58, longitude: 77.2 },
  destinationCity: "Delhi",
  stops: [{ storeId: store.id, sequenceNumber: 1 }],
});
const tripPath = workspace + "/trips/" + draft.trip.id;
const submitted = await request(tripPath + "/submit", 200, employeeToken, {});
assert.equal(submitted.trip.status, "submitted");
const approved = await request(tripPath + "/decision", 200, adminToken, {
  decision: "approved",
});
assert.equal(approved.trip.status, "approved");
assert.deepEqual(approved.trip.origin, { latitude: 28.58, longitude: 77.2 });
const observationTime = Date.now();
const departureRequest = {
  kind: "departure",
  fixes: [70, 40, 5].map((seconds, index) => ({
    latitude: index === 0 ? 28.58 : 28.583,
    longitude: 77.2,
    accuracy: 10,
    capturedAt: new Date(observationTime - seconds * 1000).toISOString(),
  })),
};
await request(tripPath + "/milestones", 403, adminToken, departureRequest);
const departure = await request(
  tripPath + "/milestones",
  200,
  employeeToken,
  departureRequest
);
assert.equal(departure.actorUserId, employee.id);
assert.equal(departure.source, "verified_origin_exit");
const departureReplay = await request(
  tripPath + "/milestones",
  200,
  employeeToken,
  departureRequest
);
assert.equal(departureReplay.id, departure.id);
const storeActivity = workspace + "/stores/" + store.id + "/activity";
const scheduled = await request(
  storeActivity + "?kind=scheduled&offset=0",
  200,
  employeeToken
);
assert.ok(scheduled.items.some((item) => item.id === approved.stops[0].id));
await request(storeActivity + "?kind=scheduled&offset=0", 403, outsideToken);
const geofencesPath = workspace + "/stores/geofences";
const geofence = {
  storeId: store.id,
  latitude: 28.6,
  longitude: 77.2,
  radiusM: 100,
  enabled: true,
};
await request(geofencesPath, 403, employeeToken, geofence);
await request(geofencesPath, 200, adminToken, geofence);
const latitudeAtDistance = (metres) =>
  geofence.latitude + ((metres / 6371000) * 180) / Math.PI;
const checkInRequest = {
  tripStopId: approved.stops[0].id,
  eventSource: "manual",
  idempotencyKey: randomUUID(),
  deviceRecordedAt: new Date().toISOString(),
  location: {
    latitude: latitudeAtDistance(99),
    longitude: geofence.longitude,
    accuracyMeters: 50,
    status: "captured_unverified",
  },
};
const visitsPath = workspace + "/visits";
await request(
  visitsPath,
  400,
  employeeToken,
  {
    ...checkInRequest,
    idempotencyKey: randomUUID(),
    location: { ...checkInRequest.location, latitude: latitudeAtDistance(101) },
  },
  "POST",
  "LOCATION_OUTSIDE_GEOFENCE"
);
await request(
  visitsPath,
  400,
  employeeToken,
  {
    ...checkInRequest,
    idempotencyKey: randomUUID(),
    location: { ...checkInRequest.location, accuracyMeters: 50.1 },
  },
  "POST",
  "LOCATION_INACCURATE"
);
await request(
  visitsPath,
  400,
  employeeToken,
  {
    ...checkInRequest,
    idempotencyKey: randomUUID(),
    deviceRecordedAt: new Date(Date.now() - 70_000).toISOString(),
  },
  "POST",
  "LOCATION_STALE"
);
await request(geofencesPath, 200, adminToken, { ...geofence, enabled: false });
await request(
  visitsPath,
  400,
  employeeToken,
  {
    ...checkInRequest,
    idempotencyKey: randomUUID(),
  },
  "POST",
  "GEOFENCE_UNAVAILABLE"
);
await request(geofencesPath, 200, adminToken, geofence);
const checkin = await request(visitsPath, 201, employeeToken, checkInRequest);
assert.equal(checkin.visit.verificationStatus, "verified");
assert.equal(checkin.visit.geofenceRadiusMeters, geofence.radiusM);
console.log(
  "Manual check-in respected the configured radius, accuracy limit, timestamp and disabled geofence."
);
const itinerary = await request(tripPath, 200, employeeToken);
const arrival = itinerary.journeyMilestones.find((row) => row.kind === "arrival");
assert.equal(arrival.source, "verified_store_check_in");
assert.equal(
  new Date(arrival.occurredAt).getTime(),
  new Date(checkin.visit.checkedInAt).getTime()
);
const replayedCheckIn = await request(visitsPath, 201, employeeToken, checkInRequest);
assert.equal(replayedCheckIn.visit.id, checkin.visit.id);
const visitPath = workspace + "/visits/" + checkin.visit.id;
const tracking = workspace + "/location";
const position = {
  tripId: draft.trip.id,
  latitude: 28.6,
  longitude: 77.2,
  accuracyM: 12,
  recordedAt: new Date().toISOString(),
};
await request(tracking + "/events", 409, employeeToken, position);
const consent = { tripId: draft.trip.id, consentRecordedAt: new Date().toISOString() };
const session = await request(tracking + "/sessions", 201, employeeToken, consent);
assert.equal(session.status, "active");
// A sample taken before the database acknowledged consent can never be replayed as fresh.
position.recordedAt = new Date(Date.parse(session.startedAt) - 1).toISOString();
await request(tracking + "/events", 422, employeeToken, position);
const waitForConsent =
  Math.max(Date.parse(session.startedAt), Date.parse(consent.consentRecordedAt)) -
  Date.now() +
  2;
assert.ok(
  waitForConsent < 5000,
  "Test device clock must be synchronized with the local database."
);
if (waitForConsent > 0)
  await new Promise((resolve) => setTimeout(resolve, waitForConsent));
position.recordedAt = new Date().toISOString();
const sent = await request(tracking + "/events", 201, employeeToken, position);
assert.equal(sent.employeeId, employee.id);
// Query through each user's JWT so an API filter cannot mask a permissive RLS policy.
async function trackingRows(table, token, columns = "trip_id") {
  const query = new URLSearchParams({
    select: columns,
    trip_id: "eq." + draft.trip.id,
    org_id: "eq." + org.id,
  });
  const response = await fetch(backend + "/rest/v1/" + table + "?" + query, {
    headers: { apikey: local.ANON_KEY, Authorization: "Bearer " + token },
    redirect: "error",
  });
  assert.equal(response.status, 200, table);
  const rows = await response.json();
  assert.ok(Array.isArray(rows), table);
  return rows;
}

async function assertClosedSession(id, expectedStatus) {
  const rows = await trackingRows(
    "trip_tracking_sessions",
    employeeToken,
    "id,status,ended_at"
  );
  const closed = rows.find((row) => row.id === id);
  assert.equal(closed?.status, expectedStatus);
  assert.ok(Number.isFinite(Date.parse(closed.ended_at)));
  assert.equal(
    rows.some((row) => row.status === "active"),
    false
  );
  // Use a new reading, not a duplicate of the previously accepted sample.
  const recordedAt = new Date().toISOString();
  await request(tracking + "/events", 409, employeeToken, { ...position, recordedAt });
  const denied = await fetch(backend + "/rest/v1/location_events", {
    method: "POST",
    headers: {
      apikey: local.ANON_KEY,
      Authorization: "Bearer " + employeeToken,
      "Content-Type": "application/json",
    },
    redirect: "error",
    body: JSON.stringify({
      org_id: org.id,
      trip_id: draft.trip.id,
      employee_id: employee.id,
      latitude: position.latitude,
      longitude: position.longitude,
      accuracy_m: position.accuracyM,
      recorded_at: recordedAt,
    }),
  });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, "42501");
  assert.equal((await trackingRows("location_events", employeeToken)).length, 1);
}

const manager = await account("manager");
const managerToken = await login(manager);
const managerInvite = await request(workspace + "/invitations", 201, adminToken, {
  email: manager.email,
  role: "manager",
  expiresInHours: 72,
});
await request(invitationPath, 200, managerToken, { token: managerInvite.inviteToken });
const updatedStore = await request(
  storePath,
  200,
  managerToken,
  {
    addressLine1: "1 Main Road, Unit 2",
  },
  "PATCH"
);
assert.equal(updatedStore.addressLine1, "1 Main Road, Unit 2");
assert.equal(updatedStore.latitude, store.latitude);
console.log(
  "Store management allowed an authorized manager edit and denied the employee edit."
);
for (const token of [employeeToken, managerToken, adminToken, outsideToken]) {
  const removed = await fetch(app + tracking + "/latest", {
    headers: { Authorization: "Bearer " + token },
  });
  assert.equal(removed.status, 404);
  for (const table of [
    "location_events",
    "latest_employee_locations",
    "trip_tracking_sessions",
  ]) {
    const rows = await trackingRows(table, token);
    assert.equal(rows.length, token === employeeToken ? 1 : 0, table);
  }
}
const stopped = await request(
  tracking + "/sessions",
  200,
  employeeToken,
  {
    tripId: draft.trip.id,
    reason: "End of test tracking",
  },
  "DELETE"
);
assert.equal(stopped.status, "stopped");
await request(tracking + "/events", 409, employeeToken, position);
await assertClosedSession(session.id, "stopped");
console.log(
  "Only the employee could read the consented GPS sample. Session closure blocked new samples."
);

if (checkin.checklistItems.length) {
  const checklistItems = checkin.checklistItems.map(({ questionKey, answerType }) => ({
    questionKey,
    answerType,
    completed: true,
    answerValue:
      answerType === "number" ? 1 : answerType === "boolean" ? true : "Checked",
  }));
  await request(visitPath, 200, employeeToken, { checklistItems }, "PATCH");
}

const photo = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWAYAAAAASUVORK5CYII=",
  "base64"
);
const file = { fileType: "image/png", fileSize: photo.length };
const ticket = await request(visitPath + "/evidence", 200, employeeToken, {
  ...file,
  originalFileName: "shelf.png",
});
assert.equal(new URL(ticket.signedUploadUrl).origin, backend);
const upload = await fetch(ticket.signedUploadUrl, {
  method: "PUT",
  headers: { "Content-Type": file.fileType },
  body: photo,
  redirect: "error",
});
assert.ok(upload.ok, "Private evidence upload returned " + upload.status);
const confirmPath = visitPath + "/evidence?action=confirm";
const confirmation = {
  ...file,
  storagePath: ticket.storagePath,
  idempotencyKey: randomUUID(),
};
const evidence = await request(confirmPath, 201, employeeToken, confirmation);
const replayedEvidence = await request(confirmPath, 201, employeeToken, confirmation);
assert.equal(replayedEvidence.id, evidence.id);
// Leave a distinct, explicitly consented session active for the checkout trigger.
const resumed = await request(tracking + "/sessions", 201, employeeToken, {
  tripId: draft.trip.id,
  consentRecordedAt: new Date().toISOString(),
});
assert.equal(resumed.status, "active");
assert.notEqual(resumed.id, session.id);
const checkoutRequest = { eventSource: "manual", idempotencyKey: randomUUID() };
const checkedOut = await request(
  visitPath + "/checkout",
  200,
  employeeToken,
  checkoutRequest
);
const replayedCheckout = await request(
  visitPath + "/checkout",
  200,
  employeeToken,
  checkoutRequest
);
assert.equal(checkedOut.visit.status, "submitted");
assert.equal(replayedCheckout.visit.checkedOutAt, checkedOut.visit.checkedOutAt);
await assertClosedSession(resumed.id, "completed");
console.log(
  "Stop and final checkout closed distinct GPS sessions. Both API and database rejected new readings."
);
assert.deepEqual(
  replayedCheckout.evidence.map((item) => item.id),
  [evidence.id]
);
const history = await request(
  storeActivity + "?kind=history&offset=0",
  200,
  employeeToken
);
assert.ok(
  history.items.some((item) => item.id === checkin.visit.id && item.checkedOutAt)
);
console.log(
  "Store activity showed the assigned visit before check-in and in history after checkout."
);
const personalReport = workspace + "/reports?scope=personal";
const personal = await request(
  personalReport + "&employeeUserId=" + admin.id,
  200,
  employeeToken
);
assert.equal(personal.days.length, 7);
assert.equal(
  personal.days.find((day) => day.date === checkedOut.visit.checkedOutAt.slice(0, 10))
    ?.count,
  1
);
const adminPersonal = await request(personalReport, 200, adminToken);
assert.ok(adminPersonal.days.every((day) => day.count === 0));
await request(personalReport, 403, outsideToken);
await request(workspace + "/reports", 403, employeeToken);
console.log("Personal reports counted only the authenticated person's completed visits.");
const outsideOrg = await request("/api/orgs", 201, outsideToken, {
  name: "Separate retail workspace",
  slug: "outside-" + randomUUID(),
  industry: "Retail",
  companySize: "1-10",
  country: "India",
});
assert.notEqual(outsideOrg.id, org.id);
const notificationPath = workspace + "/notifications";
for (const token of [employeeToken, managerToken, adminToken]) {
  const notices = await request(notificationPath, 200, token);
  for (const eventType of [
    "store_checkin",
    "store_checkout",
    "journey_recorded",
    "trip_completed",
  ]) {
    const matching = notices.items.filter(
      (item) => item.tripId === draft.trip.id && item.eventType === eventType
    );
    assert.equal(matching.length, eventType === "journey_recorded" ? 2 : 1, eventType);
    assert.ok(matching.every((item) => item.actionHref === "/trips/" + draft.trip.id));
  }
}
await request(notificationPath, 403, outsideToken);
console.log(
  "Committed trip notices reached the authorized roles once per event, with scoped trip links."
);
const evidencePath = visitPath + "/evidence?evidenceId=" + evidence.id;
await request(workspace + "/stores", 403, outsideToken);
await request(visitPath, 403, outsideToken);
await request(evidencePath, 403, outsideToken);
await request(evidencePath, 401, null);
console.log(
  "Separate workspace administrator and anonymous visitor could not access private evidence."
);

const link = await request(evidencePath, 200, adminToken);
assert.equal(new URL(link.signedDownloadUrl).origin, backend);
const download = await fetch(link.signedDownloadUrl, { redirect: "error" });
assert.ok(download.ok);
assert.deepEqual(Buffer.from(await download.arrayBuffer()), photo);
console.log(
  "Trip approval, visit execution, private evidence upload, checkout and authorized download passed."
);

// Exercise object recovery independently of the database backup in this disposable stack.
const archived = await fixture.storage
  .from("visit-evidence")
  .download(ticket.storagePath);
if (archived.error) throw archived.error;
const backupFile = join(temp, "fieldtrack-evidence-" + randomUUID());
const bytes = Buffer.from(await archived.data.arrayBuffer());
await writeFile(backupFile, bytes, { flag: "wx", mode: 0o600 });
const recoveryBucket = "restore-" + randomUUID();
const bucket = await fixture.storage.createBucket(recoveryBucket, { public: false });
if (bucket.error) throw bucket.error;
const recovery = fixture.storage.from(recoveryBucket);
const restored = await recovery.upload(ticket.storagePath, await readFile(backupFile), {
  contentType: file.fileType,
});
if (restored.error) throw restored.error;
const privateBucket = await fixture.storage.getBucket(recoveryBucket);
assert.equal(privateBucket.data?.public, false);
const restoredLink = await recovery.createSignedUrl(ticket.storagePath, 60);
if (restoredLink.error) throw restoredLink.error;
assert.equal(new URL(restoredLink.data.signedUrl).origin, backend);
const restoredResponse = await fetch(restoredLink.data.signedUrl, { redirect: "error" });
assert.ok(restoredResponse.ok);
const restoredBytes = Buffer.from(await restoredResponse.arrayBuffer());
const digest = (value) => createHash("sha256").update(value).digest("hex");
assert.equal(digest(restoredBytes), digest(photo));
assert.equal(restoredResponse.headers.get("content-type")?.split(";")[0], file.fileType);
console.log(
  "Private evidence recovered from disk into a new bucket with matching SHA-256 and MIME type."
);

await writeFile(
  recoveryManifest,
  JSON.stringify({
    employee,
    orgId: org.id,
    visitId: checkin.visit.id,
    evidenceId: evidence.id,
    backupFile,
    storagePath: ticket.storagePath,
    sha256: digest(photo),
  }),
  { flag: "wx", mode: 0o600 }
);

const androidDownloadPath = "/dashboard/mobile-app/android";
const apkFixture = Buffer.from("FieldTrack private download test fixture");
const apkFilename = "FieldTrack-Android-842ff5d.apk";
const downloadBucket = "mobile-builds";
const createdBucket = await fixture.storage.createBucket(downloadBucket, {
  public: false,
});
if (createdBucket.error) throw createdBucket.error;
const uploadedApk = await fixture.storage
  .from(downloadBucket)
  .upload(apkFilename, apkFixture, {
    contentType: "application/vnd.android.package-archive",
  });
if (uploadedApk.error) throw uploadedApk.error;
const signedOutDownload = await fetch(app + androidDownloadPath, { redirect: "manual" });
assert.equal(signedOutDownload.status, 307);
assert.equal(new URL(signedOutDownload.headers.get("location"), app).pathname, "/login");

const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const [user, heading, width] of [
    [admin, "Organization overview", 1280],
    [employee, "My fieldwork", 390],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    if (user === employee) {
      await page.goto(app);
      await page.getByRole("link", { name: "Download Android APK", exact: true }).click();
      await page.waitForURL(
        (url) =>
          url.pathname === "/login" &&
          url.searchParams.get("next") === androidDownloadPath
      );
    } else {
      await page.goto(app + "/login");
    }
    await page.locator('input[type="email"]').fill(user.email);
    await page.locator('input[type="password"]').fill(user.password);
    const submit = page.locator('form button[type="submit"]');
    if (user === employee) {
      const [apk] = await Promise.all([page.waitForEvent("download"), submit.click()]);
      assert.equal(apk.suggestedFilename(), apkFilename);
      assert.deepEqual(await readFile(await apk.path()), apkFixture);
      await page.goto(app + "/dashboard");
    } else {
      await submit.click();
    }
    await page.getByRole("heading", { name: heading, exact: true }).waitFor();
    assert.equal(
      await page.getByText("Dashboard data unavailable", { exact: true }).count(),
      0
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    );
    await page.getByLabel("More dashboard actions").click();
    await page.getByRole("link", { name: "Detailed dashboard", exact: true }).click();
    await page.waitForURL("**/dashboard?view=details");
    const androidLink = page.getByRole("link", { name: "Download Android APK" });
    await androidLink.waitFor({ state: "visible" });
    assert.equal(await androidLink.getAttribute("href"), androidDownloadPath);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      androidLink.click(),
    ]);
    assert.equal(download.suggestedFilename(), apkFilename);
    assert.deepEqual(await readFile(await download.path()), apkFixture);
    if (user === admin) {
      await page.goto(app + "/team");
      await page
        .getByRole("searchbox", { name: "Filter team members" })
        .fill(employee.email);
      await page.getByLabel("Role:", { exact: true }).selectOption("field_employee");
      await page.getByRole("button", { name: "Apply filters" }).click();
      await page
        .getByRole("table")
        .getByText(employee.email, { exact: true })
        .first()
        .waitFor();
      assert.equal(
        await page.getByRole("table").getByText(admin.email, { exact: true }).count(),
        0
      );
      await page.getByRole("link", { name: "Clear filters" }).click();
      await page
        .getByRole("table")
        .getByText(admin.email, { exact: true })
        .first()
        .waitFor();
      await page.goto(app + "/dashboard/live-tracking");
      await page.waitForURL("**/trips/progress");
      await page
        .getByRole("heading", { name: "Trip progress & milestones", exact: true })
        .waitFor();
      await page.goto(app + "/reports");
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Export CSV", exact: true }).click(),
      ]);
      assert.match(download.suggestedFilename(), /^fieldtrack-operations-.*\.csv$/);
      const csv = await readFile(await download.path(), "utf8");
      assert.ok(csv.includes(draft.trip.id));
      assert.ok(csv.includes(store.name));
    }
    await page.goto(app + "/audit");
    await page
      .getByText(
        user === admin
          ? "Enterprise Audit Trail & Governance"
          : "Audit Logs Restricted to Organization Administrators",
        { exact: true }
      )
      .first()
      .waitFor();
    await page.close();
  }
  console.log(
    "Admin desktop and employee mobile-width dashboard and audit views passed."
  );
} finally {
  await browser.close();
}
