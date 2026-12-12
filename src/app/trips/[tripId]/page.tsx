import { calculateRoutedTripProgress } from "@/modules/trips/routed-progress";
import type { calculateTripProgress } from "@/modules/trips/progress";
import { SupabaseVisitsRepository } from "@/modules/visits/repository";
import Link from "next/link";
import type { ReactNode } from "react";
import { TripDetailClient } from "@/components/trips/TripDetailClient";
import { ErrorState } from "@/components/ui/States";
import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import { SupabaseStoresRepository } from "@/modules/stores/repository";
import type { TripDetail } from "@/modules/trips/domain";
import { SupabaseTripsRepository } from "@/modules/trips/repository";
import { getTripDetailForOrg } from "@/modules/trips/service";

interface TripDetailPageProps {
  params: Promise<{ tripId: string }>;
}

export default async function TripDetailPage(
  props: TripDetailPageProps
): Promise<ReactNode> {
  const { tripId } = await props.params;
  const context = await requireActiveWorkspace();
  const { user, activeOrgId, role, tenancyRepository, supabase } = context;

  let tripDetail: TripDetail | null = null;
  const storesMap: Record<
    string,
    {
      name: string;
      city: string;
      region: string;
      addressLine1?: string;
      countryCode?: string;
      latitude?: number | null;
      longitude?: number | null;
    }
  > = {};
  const visitsMap: Record<string, { id: string; status: string }> = {};
  let progress: ReturnType<typeof calculateTripProgress> | undefined;
  let errorMessage: string | null = null;

  try {
    const tripsRepository = new SupabaseTripsRepository(supabase);
    tripDetail = await getTripDetailForOrg({
      user,
      candidateOrgId: activeOrgId,
      candidateTripId: tripId,
      tenancyRepository,
      tripsRepository,
    });

    const storeIds = tripDetail.stops.map((s) => s.storeId);
    if (storeIds.length > 0) {
      const storesRepository = new SupabaseStoresRepository(supabase);
      const stores = await storesRepository.getStoresByIds(activeOrgId, storeIds);
      for (const s of stores) {
        storesMap[s.id] = {
          name: s.name,
          city: s.city,
          region: s.region,
          addressLine1: s.addressLine1,
          countryCode: s.countryCode,
          latitude: s.latitude,
          longitude: s.longitude,
        };
      }
    }

    const stopIds = tripDetail.stops.map((s) => s.id);
    const visits = await new SupabaseVisitsRepository(supabase).listVisitsForStops(
      activeOrgId,
      stopIds
    );
    progress = await calculateRoutedTripProgress(
      tripDetail,
      visits,
      user.id,
      async () => storesMap
    );
    for (const visit of visits)
      visitsMap[visit.tripStopId] = { id: visit.id, status: visit.status };
  } catch (err) {
    errorMessage =
      err instanceof Error ? err.message : "Unable to load field trip details.";
  }

  if (errorMessage || !tripDetail) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
        <Link href="/trips" className="card-meta">
          ← Back to Field Trips
        </Link>
        <ErrorState
          title="Field trip not found"
          message={
            errorMessage ??
            "This field trip does not exist in your active workspace or you do not have permission to view it."
          }
        />
      </div>
    );
  }

  const unplannedStops = tripDetail.trip.managerAssigned
    ? await supabase
        .from("trip_unplanned_stops")
        .select(
          "id, name, category, reason, device_recorded_at, unplanned_stop_evidence(id, caption)"
        )
        .eq("organization_id", activeOrgId)
        .eq("trip_id", tripId)
        .order("device_recorded_at")
    : null;

  return (
    <TripDetailClient
      initialDetail={tripDetail}
      activeOrgId={activeOrgId}
      currentUserId={user.id}
      userRole={role}
      storesMap={storesMap}
      progress={progress}
      visitsMap={visitsMap}
      unplannedStops={unplannedStops?.data ?? undefined}
      unplannedStopsUnavailable={Boolean(unplannedStops?.error)}
    />
  );
}
