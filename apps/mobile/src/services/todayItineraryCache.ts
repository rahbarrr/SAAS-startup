import type { MobileTrip, MobileTripSummary } from "../types";
import { MobileConnectionError, MobileRequestError } from "./api";
import {
  readWorkspaceSnapshot,
  saveWorkspaceSnapshot,
  type DirectoryScope,
} from "./storeDirectoryCache";

const resource = "employee-today-itinerary";

export type TodayPreview = {
  title: string;
  stops: Pick<
    MobileTrip["stops"][number],
    "id" | "sequenceNumber" | "storeName" | "status" | "addressLine1" | "city"
  >[];
  progress?: Pick<NonNullable<MobileTrip["progress"]>, "nextStopId" | "rows">;
};

type SavedToday = { date: string; tripId: string; preview: TodayPreview };

export async function loadTodayItinerary(
  scope: DirectoryScope | null,
  date: string,
  listScheduledTrip: () => Promise<MobileTripSummary | null>,
  getItinerary: (id: string) => Promise<MobileTrip>,
  signal: AbortSignal
) {
  let scheduled: MobileTripSummary | null | undefined;
  try {
    scheduled = await listScheduledTrip();
    signal.throwIfAborted();
    const itinerary = scheduled ? await getItinerary(scheduled.id) : null;
    signal.throwIfAborted();
    if (scope) {
      const saved =
        itinerary && itinerary.status !== "completed"
          ? {
              date,
              tripId: itinerary.id,
              preview: {
                title: itinerary.title,
                stops: itinerary.stops.map(
                  ({ id, sequenceNumber, storeName, status, addressLine1, city }) => ({
                    id,
                    sequenceNumber,
                    storeName,
                    status,
                    addressLine1,
                    city,
                  })
                ),
                progress: itinerary.progress && {
                  nextStopId: itinerary.progress.nextStopId,
                  rows: itinerary.progress.rows,
                },
              },
            }
          : null;
      await saveWorkspaceSnapshot(scope, resource, saved).catch(() => {});
    }
    return { scheduled, itinerary, preview: null };
  } catch (cause) {
    if (scope && !signal.aborted) {
      if (cause instanceof MobileConnectionError) {
        const saved = await readWorkspaceSnapshot<SavedToday>(scope, resource).catch(
          () => null
        );
        if (!signal.aborted && saved) {
          if (scheduled !== undefined && scheduled?.id !== saved.tripId) {
            await saveWorkspaceSnapshot(scope, resource, null).catch(() => {});
          } else if (saved.date === date) {
            return { scheduled: null, itinerary: null, preview: saved.preview };
          }
        }
      } else if (
        cause instanceof MobileRequestError &&
        [401, 403, 404, 409].includes(cause.status)
      ) {
        await saveWorkspaceSnapshot(scope, resource, null).catch(() => {});
      }
    }
    throw cause;
  }
}
