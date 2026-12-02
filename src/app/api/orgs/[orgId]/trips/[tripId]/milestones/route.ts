import type { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { jsonError, jsonSuccess } from "@/lib/http/envelope";
import { createUserServerSupabaseClient } from "@/lib/supabase/server";
import {
  resolveTenantContext,
  requireOrgPermission,
} from "@/modules/tenancy/authorization";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";
import { SupabaseTripsRepository } from "@/modules/trips/repository";

const paramsSchema = z.object({ orgId: z.string().uuid(), tripId: z.string().uuid() });
const milestoneSchema = z.object({ kind: z.enum(["departure", "arrival"]) }).strict();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ orgId: string; tripId: string }> }
) {
  try {
    const { orgId, tripId } = paramsSchema.parse(await context.params);
    const supabase = await createUserServerSupabaseClient();
    const user = await getAuthenticatedUser(supabase);
    const tenant = await resolveTenantContext({
      user,
      candidateOrgId: orgId,
      repository: new SupabaseTenancyRepository(supabase),
    });
    requireOrgPermission(tenant, "trips:create_own");
    const { kind } = milestoneSchema.parse(await request.json().catch(() => null));
    return jsonSuccess(
      await new SupabaseTripsRepository(supabase).recordJourneyMilestone(
        orgId,
        tripId,
        kind
      ),
      200
    );
  } catch (error) {
    return jsonError(error);
  }
}
