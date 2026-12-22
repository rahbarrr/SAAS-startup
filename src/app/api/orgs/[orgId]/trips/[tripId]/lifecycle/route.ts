import type { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import { createUserServerSupabaseClient } from "@/lib/supabase/server";
import { resolveTenantContext } from "@/modules/tenancy/authorization";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";
import { upsertTripDraftInputSchema } from "@/modules/trips/schemas";

const identifier = z.string().uuid();
const updatedAt = z.string().datetime({ offset: true });
const note = z.string().trim().max(1000);
const input = z.discriminatedUnion("action", [
  z
    .object({
      action: z.enum([
        "start",
        "submit",
        "resubmit",
        "cancel",
        "request_corrections",
        "close",
      ]),
      expectedUpdatedAt: updatedAt,
      note: note.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("edit"),
      expectedUpdatedAt: updatedAt,
      plan: upsertTripDraftInputSchema.refine((plan) => plan.stops.length > 0),
    })
    .strict(),
  z
    .object({
      action: z.literal("update_active"),
      expectedUpdatedAt: updatedAt,
      note: note.min(3),
      plan: z.object({ stopId: identifier, plannedAt: updatedAt }).strict().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("manual_visit"),
      stopId: identifier,
      note: note.min(3),
      deviceRecordedAt: updatedAt.optional(),
      idempotencyKey: z.string().min(1).max(128).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("capture_unplanned_stop"),
      stopId: identifier,
      name: z.string().trim().min(1).max(120),
      category: z.enum(["customer", "hotel", "restaurant", "transport", "other"]),
      reason: note.min(3),
      deviceRecordedAt: updatedAt,
    })
    .strict(),
  z.object({ action: z.literal("read_shared_location") }).strict(),
  z
    .object({
      action: z.literal("share_location"),
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
    })
    .strict(),
]);

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ orgId: string; tripId: string }> }
): Promise<Response> {
  try {
    const { orgId, tripId } = z
      .object({ orgId: identifier, tripId: identifier })
      .parse(await context.params);
    const supabase = await createUserServerSupabaseClient();
    const user = await getAuthenticatedUser(supabase);
    if (!user) {
      throw new AppError("UNAUTHENTICATED", "Sign in to continue", 401);
    }
    await resolveTenantContext({
      user,
      candidateOrgId: orgId,
      repository: new SupabaseTenancyRepository(supabase),
    });

    const body = input.parse(await request.json().catch(() => null));
    const scope = { p_org_id: orgId, p_trip_id: tripId };
    let result;
    if (body.action === "capture_unplanned_stop") {
      result = await supabase.rpc("capture_unplanned_stop", {
        ...scope,
        p_stop_id: body.stopId,
        p_name: body.name,
        p_category: body.category,
        p_reason: body.reason,
        p_device_recorded_at: body.deviceRecordedAt,
      });
    } else if (body.action === "manual_visit") {
      const { data: stop, error } = await supabase
        .from("trip_stops")
        .select("id")
        .eq("id", body.stopId)
        .eq("trip_id", tripId)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error || !stop) {
        throw new AppError("FORBIDDEN_RESOURCE_ACCESS", "Trip stop unavailable", 403);
      }
      result = await supabase.rpc("check_in_trip_stop", {
        p_org_id: orgId,
        p_trip_stop_id: body.stopId,
        p_location_status: "unavailable",
        p_source: "manual",
        p_verification_status: "pending_review",
        p_verification_notes: body.note,
        p_device_timestamp: body.deviceRecordedAt,
        p_idempotency_key: body.idempotencyKey,
      });
    } else if (
      body.action === "share_location" ||
      body.action === "read_shared_location"
    ) {
      result = await supabase.rpc("assigned_trip_work_location", {
        ...scope,
        ...(body.action === "share_location"
          ? { p_latitude: body.latitude, p_longitude: body.longitude }
          : {}),
      });
    } else {
      result = await supabase.rpc("advance_assigned_trip", {
        ...scope,
        p_action: body.action,
        p_expected_updated_at: body.expectedUpdatedAt,
        p_note: "note" in body ? body.note : undefined,
        p_plan: "plan" in body ? body.plan : undefined,
      });
    }
    if (result.error) {
      const { code, message } = result.error;
      if (code === "42501")
        throw new AppError(
          "FORBIDDEN_RESOURCE_ACCESS",
          "This trip action is outside your access",
          403
        );
      if (code === "40001" || code === "23505")
        throw new AppError("CONFLICT", message, 409);
      if (/^(22|23502$|23514$)/.test(code)) {
        throw new AppError(
          "VALIDATION_ERROR",
          code === "22023" ? message : "Check the trip details",
          400
        );
      }
      throw new AppError("INTERNAL_ERROR", "Unable to save the trip action", 500);
    }
    return jsonSuccess(result.data);
  } catch (error) {
    return jsonError(error);
  }
}
