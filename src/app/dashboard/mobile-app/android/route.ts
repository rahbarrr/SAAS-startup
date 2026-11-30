import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";

const defaultFilename = "FieldTrack-Android-842ff5d.apk";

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
    return new Response("The Android download is temporarily unavailable.", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const { data, error } = await createAdminServerSupabaseClient()
    .storage.from("mobile-builds")
    .createSignedUrl(filename, 60, { download: filename });
  if (error || !data?.signedUrl) {
    return new Response("The Android download is temporarily unavailable.", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
  return new Response(null, {
    status: 303,
    headers: { Location: data.signedUrl, "Cache-Control": "private, no-store" },
  });
}
