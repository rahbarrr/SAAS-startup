import { after, type NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import { createUserServerSupabaseClient } from "@/lib/supabase/server";
import { notifyTripOwnerOfDecision } from "@/modules/notifications/mobile-push";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";
import { SupabaseTripsRepository } from "@/modules/trips/repository";
import { decideTripForOrg } from "@/modules/trips/service";

interface RouteContext {
  params: Promise<{ orgId: string; tripId: string }>;
}

export async function POST(
  request: NextRequest,
  context: RouteContext
): Promise<Response> {
  try {
    const { orgId, tripId } = await context.params;
    const supabase = await createUserServerSupabaseClient();
    const user = await getAuthenticatedUser(supabase);
    const tenancyRepository = new SupabaseTenancyRepository(supabase);
    const tripsRepository = new SupabaseTripsRepository(
      supabase,
      process.env.EXPO_PUSH_ACCESS_TOKEN?.trim()
        ? {
            // A cron password alone does not mean the push worker is running.
            queue:
              process.env.FIELDTRACK_TRIP_PUSH_WORKER_ENABLED === "true" &&
              Boolean(process.env.CRON_SECRET?.trim()),
            sendDirect: (workspaceId, ownerId) =>
              after(() => notifyTripOwnerOfDecision(workspaceId, ownerId)),
          }
        : undefined
    );

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new AppError("VALIDATION_ERROR", "Request body must be valid JSON", 400);
    }

    const decided = await decideTripForOrg({
      user,
      candidateOrgId: orgId,
      candidateTripId: tripId,
      rawInput: body,
      tenancyRepository,
      tripsRepository,
    });

    return jsonSuccess(decided, 200);
  } catch (error) {
    return jsonError(error);
  }
}
