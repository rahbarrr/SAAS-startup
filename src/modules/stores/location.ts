export interface StoreLocation {
  id: string;
  name: string;
  address: string;
  formatted: string;
  city: string;
  state: string;
  postalCode: string;
  countryCode: string;
  latitude: number;
  longitude: number;
}

export const DEFAULT_STORE_GEOFENCE_METRES = 150;
