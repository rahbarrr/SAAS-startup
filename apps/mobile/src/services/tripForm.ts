import type { RawTripDetailResponse } from "./api";

export const travelModes = ["car", "bus", "train", "flight", "other"] as const;
export type TravelMode = (typeof travelModes)[number];
export type RouteFields = {
  startLocation: string;
  destinationCity: string;
  travelMode: TravelMode | null;
  latitude: string;
  longitude: string;
};
export type StopSchedule = {
  name?: string;
  city?: string;
  plannedAt?: string | null;
  minutes?: string;
};
export type Schedule = Record<string, StopSchedule>;

export function routeFields(trip?: RawTripDetailResponse["trip"]): RouteFields {
  return {
    startLocation:
      trip?.startLocation === "Not specified" ? "" : (trip?.startLocation ?? ""),
    destinationCity:
      trip?.destinationCity === "Not specified" ? "" : (trip?.destinationCity ?? ""),
    travelMode: travelModes.find((mode) => mode === trip?.travelMode) ?? null,
    latitude: trip?.origin?.latitude.toString() ?? "",
    longitude: trip?.origin?.longitude.toString() ?? "",
  };
}

export function localDate(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function plannedStops(detail: RawTripDetailResponse): Schedule {
  const stores = new Map(detail.executionStores?.map((store) => [store.id, store]));
  return Object.fromEntries(
    detail.stops.map((stop) => {
      const store = stores.get(stop.storeId);
      return [
        stop.storeId,
        {
          name: store?.name,
          city: store?.city,
          plannedAt: stop.plannedAt,
          minutes: stop.serviceMinutes?.toString(),
        },
      ];
    })
  );
}

export function buildItinerary(
  route: RouteFields,
  ids: string[],
  schedule: Schedule,
  startDate: string,
  endDate: string
) {
  const startLocation = route.startLocation.trim();
  const destinationCity = route.destinationCity.trim();
  if (startLocation.length < 2 || destinationCity.length < 2)
    throw new Error("Enter a starting location and destination city.");
  const road = route.travelMode === "car" || route.travelMode === "bus";
  let origin = null;
  if (road && (route.latitude.trim() || route.longitude.trim())) {
    const latitude = Number(route.latitude);
    const longitude = Number(route.longitude);
    if (
      !route.latitude.trim() ||
      !route.longitude.trim() ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    )
      throw new Error("Enter both valid origin coordinates or leave both blank.");
    origin = { latitude, longitude };
  }
  const stops = ids.map((storeId, index) => {
    const stop = schedule[storeId];
    const label = stop?.name || "Stop " + (index + 1);
    if (stop?.city && stop.city.trim().toLowerCase() !== destinationCity.toLowerCase())
      throw new Error(
        label + " is outside the destination city. Change the city or remove this stop."
      );
    const serviceMinutes = stop?.minutes?.trim() ? Number(stop.minutes) : null;
    if (
      serviceMinutes !== null &&
      (!Number.isInteger(serviceMinutes) || serviceMinutes < 1 || serviceMinutes > 1440)
    )
      throw new Error(label + " needs a visit duration between 1 and 1440 minutes.");
    const plannedAt = stop?.plannedAt ?? null;
    if (plannedAt) {
      const date = new Date(plannedAt);
      if (
        !Number.isFinite(date.getTime()) ||
        localDate(date) < startDate ||
        localDate(date) > endDate
      )
        throw new Error(label + " must be scheduled within the trip dates.");
    }
    return { storeId, sequenceNumber: index + 1, plannedAt, serviceMinutes };
  });
  return { startLocation, destinationCity, origin, travelMode: route.travelMode, stops };
}

export function validateTripFields(fields: {
  title: string;
  purpose: string;
  startDate: string;
  endDate: string;
}): Partial<Record<keyof typeof fields, string>> {
  const errors: Partial<Record<keyof typeof fields, string>> = {};
  if (fields.title.trim().length < 2 || fields.title.trim().length > 160)
    errors.title = "Use a title between 2 and 160 characters.";
  if (fields.purpose.trim().length > 1000)
    errors.purpose = "Use at most 1000 characters.";
  for (const field of ["startDate", "endDate"] as const) {
    const value = fields[field].trim();
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== value
    )
      errors[field] = "Enter a real calendar date in YYYY-MM-DD format.";
  }
  if (
    !errors.startDate &&
    !errors.endDate &&
    fields.endDate.trim() < fields.startDate.trim()
  )
    errors.endDate = "End date must be on or after the start date.";
  return errors;
}
