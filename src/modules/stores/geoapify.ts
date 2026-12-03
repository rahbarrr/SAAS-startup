import "server-only";
import { z } from "zod";
import { AppError } from "@/lib/http/envelope";
import type { StoreLocation } from "./location";

export const storeLocationRequest = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("search"),
      name: z.string().trim().min(3).max(160),
      city: z.string().trim().max(120).default(""),
      locality: z.string().trim().max(100).default(""),
      countryCode: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z]{2}$/)
        .default("in"),
    })
    .strict(),
  z
    .object({
      action: z.literal("address"),
      address: z.string().trim().min(3).max(200),
      city: z.string().trim().min(2).max(120),
      countryCode: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z]{2}$/)
        .default("in"),
    })
    .strict(),
  z
    .object({
      action: z.literal("reverse"),
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
    })
    .strict(),
]);

type LocationRequest = z.infer<typeof storeLocationRequest>;

// Correct the reported common misspellings without changing the user's input.
// All returned locations must still come from the provider.
function normalizeStoreName(name: string) {
  return /^van\s+(?:hussen|huss en|husen|heusen)$/i.test(name)
    ? "Van Heusen"
    : name;
}
const coordinates = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
});
const place = coordinates.extend({
  place_id: z.string().optional(),
  name: z.string().optional(),
  address_line1: z.string().optional(),
  address_line2: z.string().optional(),
  housenumber: z.string().optional(),
  street: z.string().optional(),
  formatted: z.string().optional(),
  city: z.string().optional(),
  town: z.string().optional(),
  village: z.string().optional(),
  state: z.string().optional(),
  postcode: z.string().optional(),
  country_code: z.string().optional(),
});
const responseSchema = z.object({
  features: z.array(z.object({ properties: z.unknown() })),
});
const cache = new Map<string, { expires: number; result: Promise<unknown[]> }>();

function providerError() {
  return new AppError(
    "LOCATION_PROVIDER_UNAVAILABLE",
    "Store lookup is temporarily unavailable. You can still enter the address and coordinates manually.",
    503
  );
}

async function lookup(
  path: string,
  params: Record<string, string>,
  apiKey: string,
  reserveCredit: () => Promise<void>
) {
  const query = new URLSearchParams({ lang: "en", ...params });
  const cacheKey =
    path +
    "?" +
    new URLSearchParams(
      [...query].map(([key, value]) => [key, value.toLowerCase().replace(/\s+/g, " ")])
    );
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.result;
  const result = (async () => {
    await reserveCredit();
    let response: Response;
    try {
      response = await fetch(
        "https://api.geoapify.com" +
          path +
          "?" +
          query +
          "&apiKey=" +
          encodeURIComponent(apiKey),
        {
          signal: AbortSignal.timeout(6500),
          cache: "no-store",
          redirect: "error",
        }
      );
    } catch {
      throw providerError();
    }
    if (response.status === 429) {
      throw new AppError(
        "RATE_LIMITED",
        "The location provider is at its request limit. Try again later or enter the location manually.",
        429
      );
    }
    if (!response.ok) throw providerError();
    const body = responseSchema.safeParse(await response.json().catch(() => null));
    if (!body.success) throw providerError();
    return body.data.features.map(({ properties }) => properties);
  })();
  if (cache.size >= 256) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  const entry = { expires: Date.now() + 10 * 60_000, result };
  cache.set(cacheKey, entry);
  void result.catch(() => {
    if (cache.get(cacheKey) === entry) cache.delete(cacheKey);
  });
  return result;
}

function toLocation(input: unknown, requestedCity = ""): StoreLocation | null {
  const parsed = place.safeParse(input);
  if (!parsed.success) return null;
  const p = parsed.data;
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  return {
    id: p.place_id ?? `${p.lat},${p.lon}`,
    name: (p.name ?? "").trim().slice(0, 160),
    address: (
      street ||
      (p.address_line1 !== p.name ? p.address_line1 : p.address_line2) ||
      ""
    ).slice(0, 200),
    formatted:
      p.formatted ?? [p.address_line1, p.address_line2].filter(Boolean).join(", "),
    city: (p.city || p.town || p.village || requestedCity).slice(0, 120),
    state: (p.state ?? "").slice(0, 100),
    postalCode: (p.postcode ?? "").slice(0, 32),
    countryCode: (p.country_code ?? "").toUpperCase(),
    latitude: p.lat,
    longitude: p.lon,
  };
}

export async function lookupStoreLocations(
  input: LocationRequest,
  apiKey: string,
  reserveCredit: () => Promise<void>
): Promise<StoreLocation[]> {
  if (input.action === "reverse") {
    const rows = await lookup(
      "/v1/geocode/reverse",
      {
        lat: input.latitude.toFixed(6),
        lon: input.longitude.toFixed(6),
        limit: "1",
      },
      apiKey,
      reserveCredit
    );
    const first = toLocation(rows[0]);
    return first ? [first] : [];
  }

  if (input.action === "address") {
    const rows = await lookup(
      "/v1/geocode/search",
      {
        text: [input.address, input.city].join(", "),
        filter: "countrycode:" + input.countryCode,
        limit: "1",
      },
      apiKey,
      reserveCredit
    );
    const result = toLocation(rows[0], input.city);
    return result ? [result] : [];
  }
  const searchName = normalizeStoreName(input.name);
  // The city is an optional search refinement, not a prerequisite.
  if (input.city.length < 2) {
    const rows = await lookup(
      "/v1/geocode/autocomplete",
      {
        text: [searchName, input.locality].filter(Boolean).join(", "),
        type: "amenity",
        filter: "countrycode:" + input.countryCode,
        limit: "10",
      },
      apiKey,
      reserveCredit
    );
    const outlets = new Map<string, StoreLocation>();
    for (const item of rows) {
      const location = toLocation(item);
      if (location?.name && location.countryCode === input.countryCode.toUpperCase()) {
        outlets.set(location.id, location);
      }
    }
    return [...outlets.values()];
  }

  const area = await lookup(
    "/v1/geocode/search",
    {
      text: [input.locality, input.city].filter(Boolean).join(", "),
      filter: "countrycode:" + input.countryCode,
      ...(input.locality ? {} : { type: "city" }),
      limit: "1",
    },
    apiKey,
    reserveCredit
  );
  const center = coordinates.safeParse(area[0]);
  if (!center.success) return [];
  const { lat, lon } = center.data;
  const boundary = place.safeParse(area[0]);
  const filter =
    !input.locality && boundary.success && boundary.data.place_id
      ? `place:${boundary.data.place_id}`
      : `circle:${lon},${lat},${input.locality ? 5000 : 20000}`;
  const results = await lookup(
    "/v2/places",
    {
      name: searchName,
      categories: "commercial",
      filter,
      bias: `proximity:${lon},${lat}`,
      limit: "20",
    },
    apiKey,
    reserveCredit
  );
  const outlets = new Map<string, StoreLocation>();
  for (const item of results) {
    const location = toLocation(item, input.city);
    if (
      location?.name &&
      (!location.countryCode || location.countryCode === input.countryCode.toUpperCase())
    ) {
      outlets.set(location.id, location);
    }
  }
  return [...outlets.values()];
}
