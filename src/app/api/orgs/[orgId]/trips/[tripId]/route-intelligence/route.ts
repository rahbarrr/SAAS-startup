import type { NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import { createUserServerSupabaseClient } from "@/lib/supabase/server";
import { evaluateTripRouteActivity } from "@/modules/routing/intelligence";
import { SupabaseStoresRepository } from "@/modules/stores/repository";
import {
  assertManagerTeamAccess,
  assertTenantResourceOwnership,
  requireOrgPermission,
  resolveTenantContext,
} from "@/modules/tenancy/authorization";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";
import { SupabaseTripsRepository } from "@/modules/trips/repository";
import { SupabaseVisitsRepository } from "@/modules/visits/repository";

interface RouteContext {
  params: Promise<{ orgId: string; tripId: string }>;
}

export async function GET(
  _request: NextRequest,
  context: RouteContext
): Promise<Response> {
  try {
    const { orgId, tripId } = await context.params;
    const supabase = await createUserServerSupabaseClient();
    const user = await getAuthenticatedUser(supabase);
    const tenancyRepository = new SupabaseTenancyRepository(supabase);
    const tripsRepository = new SupabaseTripsRepository(supabase);
    const visitsRepository = new SupabaseVisitsRepository(supabase);
    const storesRepository = new SupabaseStoresRepository(supabase);

    const tenantContext = await resolveTenantContext({
      user,
      candidateOrgId: orgId,
      repository: tenancyRepository,
    });

    requireOrgPermission(tenantContext, "trips:read_own");

    const tripDetail = await tripsRepository.getTripDetail(orgId, tripId);
    assertTenantResourceOwnership({
      context: tenantContext,
      resource: tripDetail?.trip,
      requireOwnership: true,
      allowManagerOverride: true,
    });

    if (!tripDetail) {
      throw new AppError("NOT_FOUND", "Trip not found", 404);
    }

    if (tenantContext.role === "manager") {
      await assertManagerTeamAccess({
        context: tenantContext,
        targetUserId: tripDetail.trip.ownerUserId,
        repository: tenancyRepository,
      });
    }

    const [tripVisits, stores] = await Promise.all([
      visitsRepository.listVisitsForStops(
        orgId,
        tripDetail.stops.map((s) => s.id)
      ),
      storesRepository.getStoresByIds(
        orgId,
        tripDetail.stops.map((s) => s.storeId)
      ),
    ]);
    const storesById = new Map(stores.map((store) => [store.id, store]));
    const enrichedStops = tripDetail.stops.map((stop) => ({
      ...stop,
      store: storesById.get(stop.storeId),
    }));

    const analysis = evaluateTripRouteActivity({
      trip: {
        id: tripDetail.trip.id,
        ownerUserId: tripDetail.trip.ownerUserId,
        startDate: tripDetail.trip.startDate,
        endDate: tripDetail.trip.endDate,
        status: tripDetail.trip.status,
      },
      stops: enrichedStops,
      visits: tripVisits,
    });

    return jsonSuccess(analysis, 200);
  } catch (error) {
    return jsonError(error);
  }
}
