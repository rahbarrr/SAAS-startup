import "server-only";
import { resolveTripRoadProvider } from "@/modules/routing/service";
import type { TripDetail } from "./domain";
import {
  calculateTripProgress,
  remainderWithTravel,
  type TravelEstimate,
} from "./progress";

export async function calculateRoutedTripProgress(
  detail: TripDetail,
  visits: Parameters<typeof calculateTripProgress>[2],
  userId: string,
  loadStores: () => Promise<
    Readonly<Record<string, { latitude?: number | null; longitude?: number | null }>>
  >
) {
  const now = Date.now();
  const progress = calculateTripProgress(detail.trip.status, detail.stops, visits, now);
  if (detail.trip.status !== "in_progress" || progress.estimatedServiceMinutes === null)
    return progress;
  const { remaining, previous } = remainderWithTravel(progress.rows);
  const itinerary = previous ? [previous, ...remaining] : remaining;
  if (
    itinerary.length < 2 ||
    (!previous && !remaining[0]?.checkedInAt && !remaining[0]?.plannedAt)
  )
    return progress;

  try {
    const stores = await loadStores();
    const stopStoreIds = new Map(detail.stops.map((stop) => [stop.id, stop.storeId]));
    const points = itinerary.map((row) => {
      const store = stores[stopStoreIds.get(row.id) ?? ""];
      return store?.latitude != null && store.longitude != null
        ? { latitude: store.latitude, longitude: store.longitude }
        : null;
    });
    if (points.some((point) => point === null)) return progress;
    const provider = resolveTripRoadProvider(userId);
    const travelTo = new Map<string, TravelEstimate>();
    await Promise.all(
      itinerary.slice(1).map(async (row, index) => {
        const from = points[index],
          to = points[index + 1];
        if (!from || !to) return;
        const estimate = await provider.calculateDistance(from, to);
        travelTo.set(row.id, {
          minutes: estimate.durationMinutes,
          source: estimate.distanceType,
          providerName: estimate.providerName,
        });
      })
    );
    return calculateTripProgress(detail.trip.status, detail.stops, visits, now, travelTo);
  } catch {
    return progress;
  }
}
