import { calculateRoutedTripProgress } from "@/modules/trips/routed-progress";
import type { calculateTripProgress } from "@/modules/trips/progress";
import { SupabaseVisitsRepository } from "@/modules/visits/repository";
import Link from "next/link";
import type { ReactNode } from "react";
import { TripReviewItems } from "@/components/trips/TripReviewItems";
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

  const isEmployee = role === "field_employee" && tripDetail.trip.ownerUserId === user.id;
  const isManager = role === "manager";
  const showReviewItems = tripDetail.trip.managerAssigned;
  const visitChoices = tripDetail.stops.flatMap((stop) => {
    const visit = visitsMap[stop.id];
    return visit
      ? [{ id: visit.id, label: storesMap[stop.storeId]?.name ?? "Visit" }]
      : [];
  });
  const [followUps, expenses, receipts, teamMembers] = await Promise.all([
    showReviewItems
      ? supabase
          .from("trip_follow_ups")
          .select("id, description, due_date, owner_user_id, resolved_at")
          .eq("organization_id", activeOrgId)
          .eq("trip_id", tripId)
          .order("created_at")
      : null,
    showReviewItems
      ? supabase
          .from("trip_expenses")
          .select(
            "id, visit_id, receipt_id, replacement_path, amount_minor, currency, category, status, revision, history"
          )
          .eq("organization_id", activeOrgId)
          .eq("trip_id", tripId)
          .order("created_at")
      : null,
    showReviewItems && isEmployee && visitChoices.length
      ? supabase
          .from("visit_evidence")
          .select("id, visit_id, caption")
          .eq("organization_id", activeOrgId)
          .eq("uploaded_by", user.id)
          .in(
            "visit_id",
            visitChoices.map(({ id }) => id)
          )
      : null,
    showReviewItems && isManager
      ? supabase
          .from("organization_members")
          .select("user_id")
          .eq("organization_id", activeOrgId)
          .eq("manager_user_id", user.id)
          .eq("role", "field_employee")
          .eq("status", "active")
      : null,
  ]);
  const teamIds: string[] = (teamMembers?.data ?? []).map(({ user_id }) => user_id);
  const profiles = teamIds.length
    ? await tenancyRepository.getProfilesByUserIds(teamIds)
    : {};
  const team = teamIds.map((id) => ({
    id,
    label: profiles[id]?.fullName || profiles[id]?.email || id,
  }));

  return (
    <>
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
      {showReviewItems &&
        (followUps?.error || expenses?.error || receipts?.error || teamMembers?.error ? (
          <p role="alert">
            Could not load follow-ups and expenses. Refresh to try again.
          </p>
        ) : (
          <TripReviewItems
            orgId={activeOrgId}
            tripId={tripId}
            isEmployee={isEmployee}
            isManager={isManager}
            canCreate={[
              "in_progress",
              "submitted_for_review",
              "corrections_requested",
            ].includes(tripDetail.trip.status)}
            followUps={followUps?.data ?? []}
            expenses={expenses?.data ?? []}
            visits={visitChoices}
            receipts={receipts?.data ?? []}
            team={team}
          />
        ))}
    </>
  );
}
