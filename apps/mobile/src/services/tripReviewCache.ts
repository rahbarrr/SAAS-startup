import {
  MobileConnectionError,
  MobileRequestError,
  type FieldTrackMobileApiClient,
  type RawTripDetailResponse,
} from "./api";
import {
  readWorkspaceSnapshot,
  saveWorkspaceSnapshot,
  type DirectoryScope,
} from "./storeDirectoryCache";

export function clearSavedTripReview(scope: DirectoryScope, tripId: string) {
  return saveWorkspaceSnapshot(scope, `trip-review:${tripId}`, null);
}

export async function loadTripReview(
  client: Pick<FieldTrackMobileApiClient, "getTripReview">,
  scope: DirectoryScope | null,
  tripId: string,
  signal: AbortSignal
) {
  const resource = `trip-review:${tripId}`;
  try {
    const detail = await client.getTripReview(tripId, signal);
    if (scope && !signal.aborted) {
      const trip = { ...detail.trip };
      delete trip.origin;
      const executionStores = detail.executionStores?.map(
        ({ id, name, addressLine1, city }) => ({
          id,
          name,
          addressLine1,
          city,
          latitude: null,
          longitude: null,
        })
      );
      await saveWorkspaceSnapshot(scope, resource, {
        trip,
        stops: detail.stops,
        executionStores,
        progress: detail.progress,
        journeyMilestones: detail.journeyMilestones?.map(
          ({ id, kind, placeLabel, occurredAt, source, actorUserId }) => ({
            id, kind, placeLabel, occurredAt, source, actorUserId,
          })
        ),
        auditEvents: detail.auditEvents,
      }).catch(() => {});
    }
    return { detail, saved: false };
  } catch (error) {
    if (scope && !signal.aborted) {
      // Only an unreachable server permits offline review. Access denials always win.
      if (error instanceof MobileConnectionError) {
        const detail = await readWorkspaceSnapshot<RawTripDetailResponse>(
          scope,
          resource
        ).catch(() => null);
        if (detail && !signal.aborted) return { detail, saved: true };
      } else if (
        error instanceof MobileRequestError &&
        [401, 403, 404].includes(error.status)
      ) {
        await clearSavedTripReview(scope, tripId).catch(() => {});
      }
    }
    throw error;
  }
}
