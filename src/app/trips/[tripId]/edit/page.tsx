import Link from "next/link";
import type { ReactNode } from "react";
import { TripPlanForm } from "@/components/trips/TripPlanForm";
import { ErrorState } from "@/components/ui/States";
import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import { SupabaseStoresRepository } from "@/modules/stores/repository";
import { listStoresForOrg } from "@/modules/stores/service";
import { SupabaseTripsRepository } from "@/modules/trips/repository";
import { getTripDetailForOrg } from "@/modules/trips/service";

interface EditTripPageProps {
  params: Promise<{ tripId: string }>;
}

export default async function EditTripPage(props: EditTripPageProps): Promise<ReactNode> {
  const { tripId } = await props.params;
  const context = await requireActiveWorkspace();
  const { user, activeOrgId, tenancyRepository, supabase } = context;

  let availableStores: {
    id: string;
    name: string;
    region: string;
    city: string;
    active: boolean;
    addressLine1?: string;
    countryCode?: string;
    latitude?: number | null;
    longitude?: number | null;
  }[] = [];
  let tripDetail: Awaited<ReturnType<typeof getTripDetailForOrg>> | null = null;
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

    const storesRepository = new SupabaseStoresRepository(supabase);
    const storesResult = await listStoresForOrg({
      user,
      candidateOrgId: activeOrgId,
      rawQuery: { active: true, limit: 100 },
      tenancyRepository,
      storesRepository,
    });

    availableStores = storesResult.items.map((s) => ({
      id: s.id,
      name: s.name,
      region: s.region,
      city: s.city,
      active: s.active,
      addressLine1: s.addressLine1,
      countryCode: s.countryCode,
      latitude: s.latitude,
      longitude: s.longitude,
    }));
  } catch (err) {
    errorMessage =
      err instanceof Error ? err.message : "Unable to load trip for editing.";
  }

  if (errorMessage || !tripDetail) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
        <Link href="/trips" className="card-meta">
          ← Back to Field Trips
        </Link>
        <ErrorState
          title="Trip not found"
          message={
            errorMessage ?? "This field trip does not exist in your active workspace."
          }
        />
      </div>
    );
  }

  const isOwner = tripDetail.trip.ownerUserId === user.id;
  const isEditableStatus =
    tripDetail.trip.status === "draft" || tripDetail.trip.status === "changes_requested";

  const managerEdit = context.role === "manager" && tripDetail.trip.status === "assigned";
  if (!managerEdit && (!isOwner || !isEditableStatus)) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
        <Link href={`/trips/${tripId}`} className="card-meta">
          ← Back to Trip Details
        </Link>
        <ErrorState
          title="Trip cannot be edited"
          message={
            !isOwner
              ? "Only the assigned field representative who owns this trip can edit its draft."
              : `Trips in '${tripDetail.trip.status}' status cannot be modified.`
          }
        />
      </div>
    );
  }

  return (
    <TripPlanForm
      activeOrgId={activeOrgId}
      tripId={tripId}
      mode="edit"
      assignedTripUpdatedAt={managerEdit ? tripDetail.trip.updatedAt : undefined}
      initialTitle={tripDetail.trip.title}
      initialPurpose={tripDetail.trip.purpose}
      initialTravelMode={tripDetail.trip.travelMode ?? ""}
      initialOrigin={tripDetail.trip.origin}
      initialStartLocation={tripDetail.trip.startLocation ?? ""}
      initialDestinationCity={tripDetail.trip.destinationCity ?? ""}
      initialStartDate={tripDetail.trip.startDate}
      initialEndDate={tripDetail.trip.endDate}
      initialStatus={tripDetail.trip.status}
      initialStops={tripDetail.stops.map((s) => ({
        storeId: s.storeId,
        plannedAt: s.plannedAt ?? "",
        serviceMinutes: s.serviceMinutes,
      }))}
      availableStores={availableStores}
    />
  );
}
