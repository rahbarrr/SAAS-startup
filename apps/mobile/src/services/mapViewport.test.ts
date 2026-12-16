import { describe, expect, it } from "vitest";
import { mapViewport, tileSize } from "./mapViewport";

function measuredViewport(...input: Parameters<typeof mapViewport>) {
  const view = mapViewport(...input);
  if (!view) throw new Error("Expected a measured viewport");
  return view;
}

const store = { latitude: 28.62, longitude: 77.22 };

describe("Android store and itinerary maps", () => {
  it("centers the store on the same pixel as the visible street tiles", () => {
    const view = measuredViewport([{ latitude: 0, longitude: 0 }], 348, 144);
    expect(view.pins).toEqual([{ x: 174, y: 72 }]);
    expect(view.tiles).toHaveLength(4);
    expect(view.tiles).toContainEqual({
      uri: "https://tile.openstreetmap.org/16/32768/32768.png",
      left: 174,
      top: 72,
    });
  });

  it.each([280, 348, 768])(
    "fits the route at %i dp without fetching offscreen tiles",
    (width) => {
      const view = measuredViewport(
        [store, { latitude: 28.64, longitude: 77.26 }],
        width,
        144
      );
      const [start, end] = view.pins;
      if (!start || !end) throw new Error("Expected both route pins");
      expect(start.x).toBeLessThan(end.x);
      expect(start.y).toBeGreaterThan(end.y);
      for (const point of view.pins) {
        expect(point.x).toBeGreaterThanOrEqual(24);
        expect(point.x).toBeLessThanOrEqual(width - 24);
        expect(point.y).toBeGreaterThanOrEqual(24);
        expect(point.y).toBeLessThanOrEqual(120);
      }
      expect(view.tiles.length).toBeGreaterThan(0);
      for (const tile of view.tiles) {
        expect(tile.left).toBeLessThan(width);
        expect(tile.top).toBeLessThan(144);
        expect(tile.left + tileSize).toBeGreaterThan(0);
        expect(tile.top + tileSize).toBeGreaterThan(0);
        expect(tile.uri).toMatch(
          /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/
        );
      }
    }
  );

  it("scales a check-in area in meters at the store latitude", () => {
    const view = measuredViewport([store], 320, 144, 150);
    expect(view.radius).toBeCloseTo(35.77, 0);
    expect(measuredViewport([store], 320, 144, 1000).radius).toBeLessThanOrEqual(48);
    expect(measuredViewport([store], 320, 144, -1).radius).toBe(0);
  });

  it("wraps adjacent stops and only requests valid tile columns across the date line", () => {
    const view = measuredViewport(
      [
        { ...store, longitude: 179.999 },
        { ...store, longitude: -179.999 },
      ],
      348,
      144
    );
    const [start, end] = view.pins;
    if (!start || !end) throw new Error("Expected both route pins");
    expect(end.x - start.x).toBeGreaterThan(80);
    expect(view.tiles.some((tile) => tile.uri.includes("/16/0/"))).toBe(true);
    expect(view.tiles.some((tile) => tile.uri.includes("/16/65535/"))).toBe(true);
  });

  it("avoids requests for invalid geometry, polar points and unmeasured layouts", () => {
    expect(mapViewport([], 320, 144)).toBeNull();
    expect(mapViewport([store], 0, 144)).toBeNull();
    expect(mapViewport([{ ...store, longitude: NaN }], 320, 144)).toBeNull();
    expect(measuredViewport([{ ...store, latitude: 89 }], 320, 144).tiles).toEqual([]);
  });
});
