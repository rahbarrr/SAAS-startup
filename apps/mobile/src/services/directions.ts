import { Linking } from "react-native";
import type { MobileTripStop } from "../types";

type StoreCoordinates = Pick<MobileTripStop, "latitude" | "longitude">;

export function hasStoreCoordinates<T extends StoreCoordinates>(
  stop: T
): stop is T & { latitude: number; longitude: number } {
  return (
    stop.latitude != null &&
    stop.longitude != null &&
    Math.abs(stop.latitude) <= 90 &&
    Math.abs(stop.longitude) <= 180
  );
}

export function openStoreDirections(stop: { latitude: number; longitude: number }) {
  return Linking.openURL(
    `https://www.google.com/maps/dir/?api=1&destination=${stop.latitude},${stop.longitude}`
  );
}
