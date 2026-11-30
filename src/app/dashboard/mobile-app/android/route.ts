import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";

const filename = "FieldTrack-Android-842ff5d.apk";

export async function GET() {
  await requireActiveWorkspace();
  if (process.env.FIELDTRACK_ANDROID_DOWNLOAD_ENABLED !== "true") {
    return new Response("The Android download is not available yet.", {
      status: 404,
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
