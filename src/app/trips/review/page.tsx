import Link from "next/link";
import { ErrorState } from "@/components/ui/States";
import { PermissionDeniedState } from "@/components/ui/PermissionDeniedState";
import { requireActiveWorkspace } from "@/lib/auth/workspace-context";
import { SupabaseTripsRepository } from "@/modules/trips/repository";
import { listTripsForOrg } from "@/modules/trips/service";

export default async function AssignedTripReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string }>;
}) {
  const { user, role, activeOrgId, tenancyRepository, supabase } =
    await requireActiveWorkspace();
  if (role !== "manager") {
    return (
      <PermissionDeniedState
        title="Manager review queue"
        message="Managers review submitted work for employees on their assigned team."
        currentRole={role}
        requiredPermission="Manager"
      />
    );
  }
  const { cursor } = await searchParams;
  try {
    const { items, pagination } = await listTripsForOrg({
      user,
      candidateOrgId: activeOrgId,
      rawQuery: { status: "submitted_for_review", limit: 50, cursor },
      tenancyRepository,
      tripsRepository: new SupabaseTripsRepository(supabase),
    });
    return (
      <section className="card" aria-labelledby="assigned-review-title">
        <Link href="/trips" className="card-meta">
          Back to field trips
        </Link>
        <h1 id="assigned-review-title" className="page-title">
          Completed work awaiting review
        </h1>
        {items.length === 0 ? (
          <p>No submitted trips are awaiting review.</p>
        ) : (
          <ul>
            {items.map((trip) => (
              <li key={trip.id}>
                <Link href={`/trips/${trip.id}`}>{trip.title}</Link>
                <p className="card-meta">
                  {trip.startDate} to {trip.endDate}
                </p>
              </li>
            ))}
          </ul>
        )}
        {pagination.nextCursor && (
          <Link
            className="btn btn-secondary"
            href={`/trips/review?cursor=${encodeURIComponent(pagination.nextCursor)}`}
          >
            Next page
          </Link>
        )}
      </section>
    );
  } catch {
    return (
      <ErrorState
        title="Review queue unavailable"
        message="Try refreshing the review queue."
      />
    );
  }
}
