import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { createClient } from "@supabase/supabase-js";

const verifiedBuilds = new Map([
  ["FieldTrack-Android-842ff5d.apk", "7f6b3a8f93754fdb8c076c1af567fa61ac5c84c89d54ff47df98ce3cc7dc6d46"],
  ["FieldTrack-Android-259c1ae-release.apk", "abd445e73c224cf2091e50feff138ee27f35ebe6e6dba8e8eb2961fb928656d4"],
]);
const bucketId = "mobile-builds";
const file = process.argv[2];
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
assert.ok(file, "Pass the path to a verified FieldTrack APK.");
const filename = basename(file);
const expectedHash = verifiedBuilds.get(filename);
assert.ok(expectedHash, "The filename is not a verified FieldTrack APK.");
const apk = await readFile(file);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
assert.equal(hash(apk), expectedHash, "APK differs from the verified build.");
assert.ok(
  key && (key.startsWith("sb_secret_") || key.split(".").length === 3),
  "Set a valid SUPABASE_SERVICE_ROLE_KEY in the command environment."
);
const url = "https://lrolhonkrjhuwgnmcdsj.supabase.co";
const client = createClient(url, key, { auth: { persistSession: false } });
let bucket = await client.storage.getBucket(bucketId);
if (bucket.error?.status === 404 || bucket.error?.statusCode === "404") {
  const created = await client.storage.createBucket(bucketId, { public: false });
  if (created.error) throw created.error;
  bucket = await client.storage.getBucket(bucketId);
}
if (bucket.error) throw bucket.error;
assert.equal(bucket.data.public, false, "The download bucket must be private.");

const storage = client.storage.from(bucketId);
const uploaded = await storage.upload(filename, apk, {
  contentType: "application/vnd.android.package-archive",
  upsert: false,
});
if (uploaded.error && !/already exists/i.test(uploaded.error.message))
  throw uploaded.error;
const signed = await storage.createSignedUrl(filename, 60, { download: filename });
if (signed.error) throw signed.error;
const response = await fetch(signed.data.signedUrl);
assert.ok(response.ok, "Storage could not serve the signed APK.");
assert.equal(hash(Buffer.from(await response.arrayBuffer())), hash(apk));
const anonymous = await fetch(`${url}/storage/v1/object/public/${bucketId}/${filename}`);
assert.equal(anonymous.ok, false, "Anonymous access should be denied.");
console.log("Verified the private Android download. The dashboard can now be enabled.");
