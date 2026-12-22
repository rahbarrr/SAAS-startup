import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { isUploadsEnabled } from "@/lib/env/startup";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createUserServerSupabaseClient } from "@/lib/supabase/server";
import { resolveTenantContext } from "@/modules/tenancy/authorization";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";

const identifier = z.string().uuid();
const params = z.object({ orgId: identifier, tripId: identifier, stopId: identifier });
const upload = z
  .object({
    evidenceId: identifier,
    fileType: z.enum(["image/jpeg", "application/pdf"]),
    caption: z.string().trim().min(1).max(500),
    confirm: z.boolean(),
  })
  .strict();
type Context = { params: Promise<z.infer<typeof params>> };
const bucket = "visit-evidence";

async function authorize(context: Context) {
  const supabase = await createUserServerSupabaseClient();
  const user = await getAuthenticatedUser(supabase);
  if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue", 401);
  const raw = await context.params;
  await resolveTenantContext({
    user,
    candidateOrgId: raw.orgId,
    repository: new SupabaseTenancyRepository(supabase),
  });
  return { ...params.parse(raw), supabase, user };
}

export async function POST(request: NextRequest, context: Context): Promise<Response> {
  try {
    const { orgId, tripId, stopId, supabase, user } = await authorize(context);
    const body = upload.parse(await request.json().catch(() => null));
    if (!isUploadsEnabled()) {
      throw new AppError("CONFLICT", "Evidence uploads are temporarily disabled.", 503);
    }
    if (!body.confirm)
      await enforceRateLimit({ supabase, scope: "upload", subject: user.id });
    const { data, error } = await supabase.rpc("save_unplanned_stop_evidence", {
      p_org_id: orgId,
      p_trip_id: tripId,
      p_stop_id: stopId,
      p_evidence_id: body.evidenceId,
      p_file_type: body.fileType,
      p_caption: body.caption,
      p_confirm: body.confirm,
    });
    if (error?.code === "42501")
      throw new AppError("FORBIDDEN_RESOURCE_ACCESS", "Unplanned stop unavailable", 403);
    if (error?.code === "23505" || error?.code === "40001")
      throw new AppError("CONFLICT", error.message, 409);
    if (error || !data)
      throw new AppError("INTERNAL_ERROR", "Could not save evidence", 500);
    if (data.confirmed_at) return jsonSuccess({ confirmed: true, signedUploadUrl: null });

    const ticket = await supabase.storage
      .from(bucket)
      .createSignedUploadUrl(data.storage_path);
    if (ticket.error || !ticket.data) {
      throw new AppError("INTERNAL_ERROR", "Could not prepare evidence upload", 500);
    }
    return jsonSuccess({ confirmed: false, signedUploadUrl: ticket.data.signedUrl });
  } catch (error) {
    return jsonError(error);
  }
}

export async function GET(request: NextRequest, context: Context): Promise<Response> {
  try {
    const { orgId, tripId, stopId, supabase } = await authorize(context);
    const evidenceId = identifier.parse(request.nextUrl.searchParams.get("evidenceId"));
    const { data: stop } = await supabase
      .from("trip_unplanned_stops")
      .select("id")
      .eq("organization_id", orgId)
      .eq("trip_id", tripId)
      .eq("id", stopId)
      .maybeSingle();
    if (!stop) throw new AppError("NOT_FOUND", "Unplanned stop unavailable", 404);

    const { data: evidence } = await supabase
      .from("unplanned_stop_evidence")
      .select("storage_path")
      .eq("trip_id", tripId)
      .eq("stop_id", stopId)
      .eq("id", evidenceId)
      .maybeSingle();
    if (!evidence) throw new AppError("NOT_FOUND", "Evidence unavailable", 404);

    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrl(evidence.storage_path, 300, { download: true });
    if (error || !data) throw new AppError("NOT_FOUND", "Evidence file unavailable", 404);
    return NextResponse.redirect(data.signedUrl, 307);
  } catch (error) {
    return jsonError(error);
  }
}
