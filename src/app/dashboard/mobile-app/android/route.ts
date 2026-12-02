import { get } from "@vercel/blob";
import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";

const defaultFilename = "FieldTrack-Android-842ff5d.apk";

function unavailable() {
  return new Response("The Android download is temporarily unavailable.", {
    status: 503,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET() {
  await requireActiveWorkspace();
  if (process.env.FIELDTRACK_ANDROID_DOWNLOAD_ENABLED !== "true") {
    return new Response("The Android download is not available yet.", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const filename = process.env.FIELDTRACK_ANDROID_APK_FILENAME?.trim() || defaultFilename;
  if (!/^FieldTrack-Android-[a-f0-9]{7,40}(?:-release)?\.apk$/.test(filename)) {
    return unavailable();
  }
  if (process.env.FIELDTRACK_ANDROID_APK_STORAGE === "vercel") {
    try {
      const file = await get(filename, { access: "private" });
      if (file?.statusCode !== 200) return unavailable();
      const size = file.blob.size;
      if (!Number.isSafeInteger(size) || size <= 0) return unavailable();
      return new Response(file.stream, {
        headers: {
          "Cache-Control": "private, no-store, no-transform",
          "Content-Length": String(size),
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Content-Type": "application/vnd.android.package-archive",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      return unavailable();
    }
  }

  const { data, error } = await createAdminServerSupabaseClient()
    .storage.from("mobile-builds")
    .createSignedUrl(filename, 60, { download: filename });
  if (error || !data?.signedUrl) {
    return unavailable();
  }
  return new Response(null, {
    status: 303,
    headers: { Location: data.signedUrl, "Cache-Control": "private, no-store" },
  });
}
