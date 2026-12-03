import "server-only";
import { z } from "zod";
import type { LatLng } from "./domain";
import type { DistanceCalculationResult, RouteDistanceProvider } from "./provider";
import { calculateHaversineMeters } from "./provider";

const response = z.object({
  features: z
    .array(
      z.object({
        properties: z.object({
          distance: z.number().nonnegative(),
          time: z.number().nonnegative(),
        }),
        geometry: z.object({
          type: z.literal("MultiLineString"),
          coordinates: z
            .array(
              z
                .array(
                  z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
                )
                .min(2)
            )
            .length(1),
        }),
      })
    )
    .min(1),
});

const cache = new Map<string, { result: DistanceCalculationResult; expiresAt: number }>();

export class GeoapifyStoreRouter implements RouteDistanceProvider {
  readonly providerName = "geoapify";
  constructor(
    private readonly key: string,
    private readonly reserve: () => Promise<boolean>
  ) {}
  async calculateDistance(from: LatLng, to: LatLng): Promise<DistanceCalculationResult> {
    const waypoints = [from, to].map((p) => p.latitude + "," + p.longitude).join("|");
    const cached = cache.get(waypoints);
    if (cached && cached.expiresAt > Date.now()) return cached.result;
    if (cached) cache.delete(waypoints);
    // Only local store-to-store legs. Reserve a second credit for a road detour.
    if (
      calculateHaversineMeters(from, to) > 50000 ||
      !(await this.reserve()) ||
      !(await this.reserve())
    )
      throw new Error("Road budget or local distance limit");
    const query = new URLSearchParams({ waypoints, mode: "drive", apiKey: this.key });
    const res = await fetch("https://api.geoapify.com/v1/routing?" + query, {
      signal: AbortSignal.timeout(4500),
      cache: "no-store",
      redirect: "error",
    });
    if (!res.ok) throw new Error("Road provider unavailable");
    const route = response.parse(await res.json()).features[0];
    if (!route) throw new Error("No road route returned");
    const result: DistanceCalculationResult = {
      distanceMeters: Math.round(route.properties.distance),
      durationMinutes: Math.round(route.properties.time / 60),
      distanceType: "road_network_driving",
      providerName: this.providerName,
      disclaimer:
        "Estimated road distance and time between planned stores. Routing by Geoapify using OpenStreetMap.",
      geometry: route.geometry.coordinates[0],
    };
    const oldest = cache.keys().next().value;
    if (cache.size >= 128 && oldest !== undefined) cache.delete(oldest);
    cache.set(waypoints, { result, expiresAt: Date.now() + 10 * 60000 });
    return result;
  }
}
