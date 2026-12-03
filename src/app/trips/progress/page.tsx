import Link from "next/link";
import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import { PermissionDeniedState } from "@/components/ui/PermissionDeniedState";
import { SupabaseTripsRepository } from "@/modules/trips/repository";
import { listTripsForOrg } from "@/modules/trips/service";

export default async function TripProgressPage() {
  const { role, user, activeOrgId, tenancyRepository, supabase } =
    await requireActiveWorkspace();
  if (role === "field_employee")
    return (
      <PermissionDeniedState
        currentRole={role}
        requiredPermission="tracking.view.team"
        title="Team progress restricted"
        message="Open Trips for your own itinerary."
      />
    );
  const { items } = await listTripsForOrg({
    user,
    candidateOrgId: activeOrgId,
    rawQuery: { status: "in_progress", limit: 100 },
    tenancyRepository,
    tripsRepository: new SupabaseTripsRepository(supabase),
  });
  const profiles = await tenancyRepository.getProfilesByUserIds?.(
    items.map((t) => t.ownerUserId)
  );
  return (
    <main className="mobile-page-stack">
      <h1 className="page-title">Trip progress &amp; milestones</h1>
      {items.length === 0 && <p>No trips in progress.</p>}
      {items.map((t) => (
        <article key={t.id} className="card">
          <h2 className="card-title">
            <Link href={"/trips/" + t.id}>{t.title}</Link>
          </h2>
          <p>
            {profiles?.[t.ownerUserId]?.fullName || "Assigned employee"} · In progress
          </p>
          <p>{[t.startLocation, t.destinationCity].filter(Boolean).join(" → ")}</p>
          <Link href={"/trips/" + t.id}>View schedule, visits and milestones</Link>
        </article>
      ))}
      <Link href="/trips">All trips</Link>
    </main>
  );
}
