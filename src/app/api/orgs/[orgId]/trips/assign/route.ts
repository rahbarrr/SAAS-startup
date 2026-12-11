import type { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import { createUserServerSupabaseClient } from "@/lib/supabase/server";
import { resolveTenantContext } from "@/modules/tenancy/authorization";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";
import { upsertTripDraftInputSchema } from "@/modules/trips/schemas";

const assignmentSchema = z
  .object({
    employeeId: z.string().uuid(),
    plan: upsertTripDraftInputSchema.refine((plan) => plan.stops.length > 0, {
      message: "Select at least one stop",
      path: ["stops"],
    }),
  })
  .strict();

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ orgId: string }> }
): Promise<Response> {
  try {
    const { orgId } = await params;
    const supabase = await createUserServerSupabaseClient();
    const user = await getAuthenticatedUser(supabase);
    if (!user) {
      throw new AppError("UNAUTHENTICATED", "Sign in to assign a trip", 401);
    }

    await resolveTenantContext({
      user,
      candidateOrgId: orgId,
      repository: new SupabaseTenancyRepository(supabase),
    });

    const parsed = assignmentSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success || !z.string().uuid().safeParse(orgId).success) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Select an employee and provide valid trip details and stops",
        400
      );
    }

    const { data, error } = await supabase.rpc("assign_trip", {
      p_org_id: orgId,
      p_employee_id: parsed.data.employeeId,
      p_plan: parsed.data.plan,
    });
    if (error?.code === "42501") {
      throw new AppError(
        "FORBIDDEN_INSUFFICIENT_ROLE",
        "Only managers can assign trips to their active team members",
        403
      );
    }
    if (error && /^(22|23502$|23514$)/.test(error.code)) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Check the trip details and choose distinct, active stores in this workspace",
        400
      );
    }
    if (error || !data) {
      throw new AppError("INTERNAL_ERROR", "Unable to assign the trip", 500);
    }
    return jsonSuccess({ id: data, status: "assigned" }, 201);
  } catch (error) {
    return jsonError(error);
  }
}
