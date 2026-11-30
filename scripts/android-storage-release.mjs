import assert from "node:assert/strict";
import { createHash, publicEncrypt } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const ref = "lrolhonkrjhuwgnmcdsj";
const url = `https://${ref}.supabase.co`;
const filename = "FieldTrack-Android-842ff5d.apk";
const mode = process.env.RELEASE_MODE;
assert.ok(mode === "authorize-upload" || mode === "verify");
assert.ok(process.env.SUPABASE_ACCESS_TOKEN, "Missing production access token");
const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/api-keys?reveal=true`, {
  headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}` },
});
assert.ok(response.ok, `Project authorization failed (${response.status})`);
const keys = await response.json();
const key = keys.find((entry) => entry.name === "service_role")?.api_key;
assert.ok(key, "Production service key unavailable");
console.log(`::add-mask::${key}`);
const client = createClient(url, key, { auth: { persistSession: false } });
let bucket = await client.storage.getBucket("mobile-builds");
if (mode === "authorize-upload" && (bucket.error?.status === 404 || bucket.error?.statusCode === "404")) {
  const created = await client.storage.createBucket("mobile-builds", { public: false });
  assert.ok(!created.error, "Could not create private download bucket");
  bucket = await client.storage.getBucket("mobile-builds");
}
assert.ok(!bucket.error, "Private download bucket unavailable");
assert.equal(bucket.data.public, false, "Download bucket must remain private");
const storage = client.storage.from("mobile-builds");
if (mode === "authorize-upload") {
  const signed = await storage.createSignedUploadUrl(filename, { upsert: false });
  assert.ok(!signed.error, "Could not authorize the fixed APK upload");
  // Only the short-lived, single-object upload token leaves this runner, encrypted.
  const encrypted = publicEncrypt({ key: process.env.UPLOAD_PUBLIC_KEY, oaepHash: "sha256" }, Buffer.from(signed.data.token));
  await writeFile("android-upload-grant.enc", encrypted);
  console.log("Encrypted upload grant created for the verified APK filename.");
} else {
  const signed = await storage.createSignedUrl(filename, 60);
  assert.ok(!signed.error, "APK has not been uploaded");
  const download = await fetch(signed.data.signedUrl);
  assert.ok(download.ok, "Signed APK download failed");
  const digest = createHash("sha256").update(Buffer.from(await download.arrayBuffer())).digest("hex");
  assert.equal(digest, "7f6b3a8f93754fdb8c076c1af567fa61ac5c84c89d54ff47df98ce3cc7dc6d46", "APK checksum mismatch");
  const anonymous = await fetch(`${url}/storage/v1/object/public/mobile-builds/${filename}`);
  assert.equal(anonymous.ok, false, "Anonymous APK access must be denied");
  console.log("Verified APK checksum, signed download, and denied public access.");
}
