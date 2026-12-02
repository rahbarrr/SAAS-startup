export interface PickerCoordinates {
  latitude: number;
  longitude: number;
}

export const INDIA_CENTER = { lat: 22.9734, lng: 78.6569 };
export const PINNED_ZOOM = 15;

export function validPickerCoordinates(
  latitude: number | null,
  longitude: number | null
): PickerCoordinates | null {
  if (
    latitude === null ||
    longitude === null ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  )
    return null;
  return { latitude, longitude };
}

export function coordinatesFromMap(lat: number, lng: number): PickerCoordinates | null {
  // A world map can report longitudes outside the canonical range after panning.
  return validPickerCoordinates(
    Number(lat.toFixed(6)),
    Number(
      (lng >= -180 && lng <= 180
        ? lng
        : ((((lng + 180) % 360) + 360) % 360) - 180
      ).toFixed(6)
    )
  );
}
