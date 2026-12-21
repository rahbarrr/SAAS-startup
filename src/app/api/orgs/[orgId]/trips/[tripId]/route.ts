import { calculateRoutedTripProgress } from "@/modules/trips/routed-progress";
import { SupabaseVisitsRepository } from "@/modules/visits/repository";
import type { NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { AppError, jsonError, jsonSuccess } from "@/lib/http/envelope";
import { createUserServerSupabaseClient } from "@/lib/supabase/server";
import { SupabaseStoresRepository } from "@/modules/stores/repository";
import { SupabaseTenancyRepository } from "@/modules/tenancy/repository";
import { SupabaseTripsRepository } from "@/modules/trips/repository";
import { getTripDetailForOrg, updateTripDraftForOrg } from "@/modules/trips/service";

interface RouteContext {
  params: Promise<{ orgId: string; tripId: string }>;
}

export async function GET(
  request: NextRequest,
  context: RouteContext
): Promise<Response> {
  try {
    const { orgId, tripId } = await context.params;
    const supabase = await createUserServerSupabaseClient();
    const user = await getAuthenticatedUser(supabase);
    const tenancyRepository = new SupabaseTenancyRepository(supabase);
    const tripsRepository = new SupabaseTripsRepository(supabase);

    const detail = await getTripDetailForOrg({
      user,
      candidateOrgId: orgId,
      candidateTripId: tripId,
      tenancyRepository,
      tripsRepository,
    });

    const storeIds = [...new Set(detail.stops.map((stop) => stop.storeId))];
    const storesRepository = new SupabaseStoresRepository(supabase);
    const withExecution = request.nextUrl.searchParams.get("include") === "execution";
    const [visits, stores, fences, checklist] = await Promise.all([
      new SupabaseVisitsRepository(supabase).listVisitsForStops(orgId, detail.stops.map((s) => s.id)),
      withExecution ? storesRepository.getStoresByIds(orgId, storeIds) : null,
      withExecution && storeIds.length
        ? supabase.from("store_geofences").select("store_id,latitude,longitude,radius_m,enabled")
            .eq("org_id", orgId).in("store_id", storeIds)
        : null,
      withExecution && detail.trip.managerAssigned && detail.trip.ownerUserId === user?.id
        ? supabase.rpc("preview_assigned_visit_checklist", { p_org_id: orgId, p_trip_id: tripId })
        : null,
    ]);
    if (fences?.error) throw new AppError("INTERNAL_ERROR", "Could not load trip geofences.", 500);
    const fenceByStore = new Map((fences?.data ?? []).map((fence) => [fence.store_id, fence]));
    return jsonSuccess(
      {
        ...detail,
        ...(checklist && !checklist.error && { executionChecklist: checklist.data }),
        ...(stores && { executionStores: stores.map(({ id, name, addressLine1, city, latitude, longitude }) => {
          const fence = fenceByStore.get(id);
          return { id, name, addressLine1, city, latitude, longitude,
            geofence: { latitude: fence?.latitude ?? latitude, longitude: fence?.longitude ?? longitude,
              radiusMeters: fence?.radius_m ?? 150, enabled: fence?.enabled ?? true } };
        }) }),
        progress: await calculateRoutedTripProgress(
          detail,
          visits,
          user?.id ?? "",
          async () => {
            const routeStores = stores ?? await storesRepository.getStoresByIds(orgId, storeIds);
            return Object.fromEntries(routeStores.map((store) => [store.id, store]));
          }
        ),
      },
      200
    );
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(
  request: NextRequest,
  context: RouteContext
): Promise<Response> {
  try {
    const { orgId, tripId } = await context.params;
    const supabase = await createUserServerSupabaseClient();
    const user = await getAuthenticatedUser(supabase);
    const tenancyRepository = new SupabaseTenancyRepository(supabase);
    const storesRepository = new SupabaseStoresRepository(supabase);
    const tripsRepository = new SupabaseTripsRepository(supabase);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new AppError("VALIDATION_ERROR", "Request body must be valid JSON", 400);
    }

    const updated = await updateTripDraftForOrg({
      user,
      candidateOrgId: orgId,
      candidateTripId: tripId,
      rawInput: body,
      tenancyRepository,
      storesRepository,
      tripsRepository,
    });

    return jsonSuccess(updated, 200);
  } catch (error) {
    return jsonError(error);
  }
}
