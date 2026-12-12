import { type NextRequest, NextResponse } from "next/server";
import { isUploadsEnabled } from "@/lib/env/startup";
import { enforceRateLimit } from "@/lib/rate-limit";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import { createUserServerSupabaseClient } from "@/lib/supabase/server";
import { resolveTenantContext } from "@/modules/tenancy/authorization";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";

const id = z.string().uuid();
const expense = {
  receiptId: id,
  amountMinor: z.number().int().min(1).max(100000000),
  currency: z.enum(["INR", "USD", "EUR", "GBP"]),
  category: z.enum(["transport", "food", "lodging", "other"]),
};
const revision = { id, expectedRevision: id };
const input = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("create_follow_up"),
      visitId: id,
      description: z.string().trim().min(3).max(1000),
      dueDate: z.string().date(),
    })
    .strict(),
  z.object({ action: z.literal("resolve_follow_up"), id }).strict(),
  z.object({ action: z.literal("reassign_follow_up"), id, ownerId: id }).strict(),
  z.object({ action: z.literal("submit_expense"), visitId: id, ...expense }).strict(),
  z
    .object({
      action: z.literal("resubmit_expense"),
      ...revision,
      ...expense,
      receiptId: id.optional(),
      replacementId: id.optional(),
    })
    .strict(),
  z.object({ action: z.literal("replacement_ticket"), id, replacementId: id }).strict(),
  z.object({ action: z.literal("approve_expense"), ...revision }).strict(),
  z
    .object({
      action: z.literal("request_expense_correction"),
      ...revision,
      note: z.string().trim().min(3).max(1000),
    })
    .strict(),
]);

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ orgId: string; tripId: string }> }
): Promise<Response> {
  try {
    const supabase = await createUserServerSupabaseClient();
    const user = await getAuthenticatedUser(supabase);
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue", 401);
    const params = await context.params;
    const tenant = await resolveTenantContext({
      user,
      candidateOrgId: params.orgId,
      repository: new SupabaseTenancyRepository(supabase),
    });
    const body = input.parse(await request.json().catch(() => null));
    const tripId = id.parse(params.tripId);
    if (body.action === "replacement_ticket") {
      if (!isUploadsEnabled())
        throw new AppError("CONFLICT", "Evidence uploads are temporarily disabled", 503);
      const { data: record } = await supabase
        .from("trip_expenses")
        .select("id")
        .eq("organization_id", tenant.orgId)
        .eq("trip_id", tripId)
        .eq("id", body.id)
        .eq("status", "correction_requested")
        .maybeSingle();
      const path = `expense-receipts/${tenant.orgId}/${body.id}/${body.replacementId}`;
      const allowed = await supabase.rpc("can_upload_expense_replacement", {
        p_path: path,
      });
      if (!record || !allowed.data)
        throw new AppError(
          "FORBIDDEN_RESOURCE_ACCESS",
          "Expense correction unavailable",
          403
        );
      await enforceRateLimit({ supabase, scope: "upload", subject: user.id });
      const ticket = await supabase.storage
        .from("visit-evidence")
        .createSignedUploadUrl(path);
      if (ticket.error || !ticket.data)
        throw new AppError("INTERNAL_ERROR", "Could not prepare receipt upload", 500);
      return jsonSuccess({ signedUploadUrl: ticket.data.signedUrl });
    }
    const { data, error } = await supabase.rpc("record_trip_review_item", {
      p_org_id: tenant.orgId,
      p_trip_id: tripId,
      p_input: body,
    });
    if (error?.code === "42501")
      throw new AppError(
        "FORBIDDEN_RESOURCE_ACCESS",
        "This review action is outside your access",
        403
      );
    if (error?.code === "40001") throw new AppError("CONFLICT", error.message, 409);
    if (error?.code === "23505")
      throw new AppError(
        "CONFLICT",
        "This receipt is already attached to an expense",
        409
      );
    if (error && /^(22|23502$|23514$)/.test(error.code))
      throw new AppError(
        "VALIDATION_ERROR",
        error.code === "22023" ? error.message : "Check the review item details",
        400
      );
    if (error || !data)
      throw new AppError("INTERNAL_ERROR", "Could not save the review item", 500);
    return jsonSuccess({ id: data });
  } catch (error) {
    return jsonError(error);
  }
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ orgId: string; tripId: string }> }
): Promise<Response> {
  try {
    const supabase = await createUserServerSupabaseClient();
    const user = await getAuthenticatedUser(supabase);
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue", 401);
    const params = await context.params;
    const tenant = await resolveTenantContext({
      user,
      candidateOrgId: params.orgId,
      repository: new SupabaseTenancyRepository(supabase),
    });
    const { data: expense } = await supabase
      .from("trip_expenses")
      .select("replacement_path")
      .eq("organization_id", tenant.orgId)
      .eq("trip_id", id.parse(params.tripId))
      .eq("id", id.parse(request.nextUrl.searchParams.get("expenseId")))
      .maybeSingle();
    if (!expense?.replacement_path)
      throw new AppError("NOT_FOUND", "Replacement receipt unavailable", 404);
    const result = await supabase.storage
      .from("visit-evidence")
      .createSignedUrl(expense.replacement_path, 300, { download: true });
    if (result.error || !result.data)
      throw new AppError("NOT_FOUND", "Replacement receipt unavailable", 404);
    return NextResponse.redirect(result.data.signedUrl, 307);
  } catch (error) {
    return jsonError(error);
  }
}
