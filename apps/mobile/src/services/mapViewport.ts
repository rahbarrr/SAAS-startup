export type MapPoint = { latitude: number; longitude: number };

export const tileSize = 256;
const maxLatitude = 85.05112878;
const earthCircumference = 40_075_017;

// A static Web Mercator viewport for the planned stores. No device fix is needed.
export function mapViewport(
  points: readonly MapPoint[],
  width: number,
  height: number,
  radiusMeters?: number
) {
  const first = points[0];
  if (
    !first ||
    !Number.isFinite(width + height) ||
    width <= 48 ||
    height <= 48 ||
    points.some((p) => !(Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180))
  )
    return null;

  const projected = points.map(({ latitude, longitude }) => {
    const radians =
      (Math.max(-maxLatitude, Math.min(maxLatitude, latitude)) * Math.PI) / 180;
    // Keep adjacent stops together across the international date line.
    const longitudeDelta = ((longitude - first.longitude + 540) % 360) - 180;
    return {
      x: (first.longitude + longitudeDelta + 180) / 360,
      y: (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2,
    };
  });
  const xs = projected.map((p) => p.x),
    ys = projected.map((p) => p.y);
  const left = Math.min(...xs),
    right = Math.max(...xs);
  const top = Math.min(...ys),
    bottom = Math.max(...ys);
  const radius =
    radiusMeters &&
    radiusMeters > 0 &&
    Number.isFinite(radiusMeters) &&
    Math.abs(first.latitude) <= maxLatitude
      ? radiusMeters / (earthCircumference * Math.cos((first.latitude * Math.PI) / 180))
      : 0;
  const scale = Math.min(
    (width - 48) / Math.max(right - left, radius * 2),
    (height - 48) / Math.max(bottom - top, radius * 2)
  );
  const zoom = Math.max(0, Math.min(16, Math.floor(Math.log2(scale / tileSize))));
  const columns = 2 ** zoom;
  const world = columns * tileSize;
  const x0 = ((left + right) * world) / 2 - width / 2;
  const y0 = ((top + bottom) * world) / 2 - height / 2;
  const pins = projected.map((p) => ({ x: p.x * world - x0, y: p.y * world - y0 }));
  const tiles = [];
  if (points.every((p) => Math.abs(p.latitude) <= maxLatitude)) {
    for (let x = Math.floor(x0 / tileSize); x * tileSize < x0 + width; x++) {
      for (
        let y = Math.max(0, Math.floor(y0 / tileSize));
        y < columns && y * tileSize < y0 + height;
        y++
      ) {
        const column = ((x % columns) + columns) % columns;
        tiles.push({
          uri: `https://tile.openstreetmap.org/${zoom}/${column}/${y}.png`,
          left: x * tileSize - x0,
          top: y * tileSize - y0,
        });
      }
    }
  }
  return { pins, tiles, radius: radius * world };
}
