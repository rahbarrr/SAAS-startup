import { afterEach, describe, expect, it, vi } from "vitest";
import { lookupStoreLocations, storeLocationRequest } from "../geoapify";

function geoJson(...properties: object[]) {
  return Response.json({ features: properties.map((p) => ({ properties: p })) });
}

describe("Geoapify store lookup", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["Van Heusen", "Mumbai"],
    ["Allen Solly", "Bengaluru"],
    ["Peter England", "Hyderabad"],
    ["Reliance Trends", "Chennai"],
  ])(
    "queries multiple %s outlets in %s and caches permitted responses",
    async (name, city) => {
      const fixture = (i: number) => ({
        place_id: "fixture-" + i,
        name,
        lat: 12 + i / 100,
        lon: 77,
        street: "Test Road",
        housenumber: String(i),
        city,
        state: "Test State",
        postcode: "123456",
        country_code: "in",
      });
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(geoJson({ lat: 12, lon: 77, place_id: "boundary" }))
        .mockResolvedValueOnce(
          geoJson(fixture(1), fixture(2), fixture(2), { name: "bad point" })
        );
      const reserve = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("fetch", fetch);

      const input = storeLocationRequest.parse({ action: "search", name, city });
      const result = await lookupStoreLocations(input, "test-key", reserve);
      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        name,
        city,
        postalCode: "123456",
        address: "1 Test Road",
        countryCode: "IN",
      });

      const [geocode, places] = fetch.mock.calls.map(([value]) => new URL(value));
      expect(geocode?.searchParams.get("filter")).toBe("countrycode:in");
      expect(places?.pathname).toBe("/v2/places");
      expect(places?.searchParams.get("name")).toBe(name);
      expect(places?.searchParams.get("filter")).toBe("place:boundary");
      expect(places?.searchParams.get("limit")).toBe("20");
      expect(await lookupStoreLocations(input, "test-key", reserve)).toEqual(result);
      expect(reserve).toHaveBeenCalledTimes(2);
    }
  );

  it("suggests named outlets without a city and corrects the reported typo", async () => {
    const fetch = vi.fn().mockResolvedValue(
      geoJson(
        {
          place_id: "outlet-1",
          name: "Van Heusen",
          lat: 19.1,
          lon: 72.8,
          city: "Mumbai",
          country_code: "in",
        },
        {
          place_id: "outlet-2",
          name: "Van Heusen",
          lat: 12.9,
          lon: 77.6,
          city: "Bengaluru",
          country_code: "in",
        },
        { place_id: "foreign", name: "Van Heusen", lat: 40, lon: -74, country_code: "us" },
        { lat: 19, lon: 72, city: "Mumbai", country_code: "in" }
      )
    );
    vi.stubGlobal("fetch", fetch);
    const reserve = vi.fn().mockResolvedValue(undefined);
    const input = storeLocationRequest.parse({ action: "search", name: "van hussen" });
    expect(input).toMatchObject({ city: "", countryCode: "in" });
    const result = await lookupStoreLocations(input, "test-key", reserve);
    expect(result.map(({ city }) => city)).toEqual(["Mumbai", "Bengaluru"]);
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/v1/geocode/autocomplete");
    expect(url.searchParams.get("text")).toBe("Van Heusen");
    expect(url.searchParams.get("type")).toBe("amenity");
    expect(url.searchParams.get("filter")).toBe("countrycode:in");
    expect(reserve).toHaveBeenCalledTimes(1);
  });

  it("accepts a partial name and optional locality without a city", async () => {
    const fetch = vi.fn().mockResolvedValue(geoJson());
    vi.stubGlobal("fetch", fetch);
    const result = await lookupStoreLocations(
      storeLocationRequest.parse({
        action: "search",
        name: "Allen Sol",
        city: "",
        locality: "Koramangala",
      }),
      "test-key",
      async () => undefined
    );
    expect(result).toEqual([]);
    expect(new URL(String(fetch.mock.calls[0]?.[0])).searchParams.get("text")).toBe(
      "Allen Sol, Koramangala"
    );
  });

  it("scopes locality to a radius and the selected international country", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(geoJson({ lat: 43.6, lon: -79.4, place_id: "downtown" }))
      .mockResolvedValueOnce(geoJson());
    vi.stubGlobal("fetch", fetch);
    const result = await lookupStoreLocations(
      storeLocationRequest.parse({
        action: "search",
        name: "Test Retail",
        city: "Toronto",
        countryCode: "CA",
        locality: "Yorkville",
      }),
      "test-key",
      async () => undefined
    );
    expect(result).toEqual([]);
    expect(new URL(String(fetch.mock.calls[0]?.[0])).searchParams.get("text")).toBe(
      "Yorkville, Toronto"
    );
    expect(new URL(String(fetch.mock.calls[1]?.[0])).searchParams.get("filter")).toBe(
      "circle:-79.4,43.6,5000"
    );
  });

  it("geocodes a manually typed address inside its selected country", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(geoJson({ lat: 19.07, lon: 72.88, city: "Mumbai" }));
    vi.stubGlobal("fetch", fetch);
    const result = await lookupStoreLocations(
      storeLocationRequest.parse({
        action: "address",
        address: "10 Fixture Street",
        city: "Mumbai",
        countryCode: "IN",
      }),
      "test-key",
      async () => undefined
    );
    expect(result).toMatchObject([{ latitude: 19.07, longitude: 72.88 }]);
    const query = new URL(String(fetch.mock.calls[0]?.[0])).searchParams;
    expect(query.get("text")).toBe("10 Fixture Street, Mumbai");
    expect(query.get("filter")).toBe("countrycode:in");
  });

  it("reverse geocodes a pin and fails closed when the credit cannot be reserved", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        geoJson({ lat: 18.52, lon: 73.85, city: "Pune", street: "MG Road" })
      );
    vi.stubGlobal("fetch", fetch);
    const input = storeLocationRequest.parse({
      action: "reverse",
      latitude: 18.52,
      longitude: 73.85,
    });
    await expect(
      lookupStoreLocations(input, "test-key", async () => {
        throw new Error("Quota reached");
      })
    ).rejects.toThrow("Quota reached");
    expect(fetch).not.toHaveBeenCalled();
    expect(
      await lookupStoreLocations(input, "test-key", async () => undefined)
    ).toMatchObject([{ city: "Pune", address: "MG Road", latitude: 18.52 }]);
    expect(new URL(String(fetch.mock.calls[0]?.[0])).pathname).toBe(
      "/v1/geocode/reverse"
    );
  });
});
