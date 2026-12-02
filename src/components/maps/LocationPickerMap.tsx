"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { requestStoreLocations } from "../stores/StoreNameLookup";
import {
  DEFAULT_STORE_GEOFENCE_METRES,
  type StoreLocation,
} from "@/modules/stores/location";
import { validPickerCoordinates, type PickerCoordinates } from "./pickerCoordinates";
import styles from "./LocationPickerMap.module.css";

const LeafletLocationPicker = dynamic(() => import("./LeafletLocationPicker"), {
  ssr: false,
  loading: () => (
    <p className={styles.notice} role="status">
      Loading OpenStreetMap…
    </p>
  ),
});
const emptyResults: StoreLocation[] = [];

export interface PickerMapProps {
  coords: PickerCoordinates | null;
  onChange: (coords: PickerCoordinates | null) => void;
  height: string;
  zoom: number;
  readOnly: boolean;
  results: StoreLocation[];
  onSelect?: (place: StoreLocation) => void;
}

export function LocationPickerMap({
  latitude,
  longitude,
  onChange,
  height = "260px",
  zoom = 5,
  readOnly = false,
  results = emptyResults,
  onSelect,
  orgId,
  onAddress,
  addressQuery,
}: Pick<PickerMapProps, "onChange" | "onSelect"> &
  Partial<Pick<PickerMapProps, "height" | "zoom" | "readOnly" | "results">> & {
    latitude: number | null;
    longitude: number | null;
    orgId: string;
    onAddress?: (address: StoreLocation) => void;
    addressQuery?: { address: string; city: string; countryCode: string };
  }) {
  const coords = validPickerCoordinates(latitude, longitude);
  const pending = useRef<AbortController>(null);
  const [lastLookup, setLastLookup] = useState<{ pin: string; message: string }>();
  const pin = JSON.stringify([latitude, longitude, orgId]);
  const searchAddress = addressQuery?.address;
  const searchCity = addressQuery?.city;
  const searchCountry = addressQuery?.countryCode;
  const addressKey = JSON.stringify([pin, searchAddress, searchCity, searchCountry]);
  const lookupStatus =
    lastLookup && [pin, addressKey].includes(lastLookup.pin) ? lastLookup.message : "";

  useEffect(
    () => () => pending.current?.abort(),
    [latitude, longitude, orgId, searchAddress, searchCity, searchCountry]
  );
  async function geocodeAddress(query: NonNullable<typeof addressQuery>) {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setLastLookup({ pin: addressKey, message: "Finding address coordinates…" });
    try {
      const [result] = await requestStoreLocations(
        orgId,
        { action: "address", ...query },
        request.signal
      );
      if (request.signal.aborted) return;
      if (result) {
        onChange({ latitude: result.latitude, longitude: result.longitude });
      } else {
        setLastLookup({
          pin: addressKey,
          message:
            "No address found. Check the street and city or place the pin manually.",
        });
      }
    } catch (error) {
      if (!request.signal.aborted)
        setLastLookup({
          pin: addressKey,
          message:
            error instanceof Error
              ? error.message
              : "Could not find address coordinates.",
        });
    }
  }

  async function findAddress(point: PickerCoordinates) {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    const setReverseStatus = (message: string) => setLastLookup({ pin, message });
    setReverseStatus("Finding the nearest address…");
    try {
      const [result] = await requestStoreLocations(
        orgId,
        { action: "reverse", ...point },
        request.signal
      );
      if (!request.signal.aborted) {
        if (result) onAddress?.(result);
        setReverseStatus(
          result
            ? "Nearest address filled in. Check it before saving."
            : "No nearby address found. Enter the address manually."
        );
      }
    } catch (error) {
      if (!request.signal.aborted)
        setReverseStatus(
          error instanceof Error ? error.message : "Could not find an address."
        );
    }
  }

  return (
    <div className={styles.picker}>
      <LeafletLocationPicker
        {...{ coords, onChange, height, zoom, readOnly, results, onSelect }}
      />
      <div className={styles.footer}>
        <span className={styles.coordinates}>
          <MapPin size={14} className="shrink-0" aria-hidden="true" />
          {coords ? (
            <span>
              <strong>Selected coordinates</strong> {coords.latitude.toFixed(6)},{" "}
              {coords.longitude.toFixed(6)}
            </span>
          ) : (
            <span>
              {readOnly
                ? "No coordinates saved."
                : "Select an outlet, tap the map or enter coordinates below."}
            </span>
          )}
        </span>
        {!readOnly ? (
          <div className={styles.actions}>
            {addressQuery ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void geocodeAddress(addressQuery)}
              >
                Find pin from address
              </button>
            ) : null}
            {coords ? (
              <>
                <button
                  type="button"
                  onClick={() => void findAddress(coords)}
                  className="btn btn-secondary"
                >
                  Find address at pin
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLastLookup(undefined);
                    onChange(null);
                  }}
                  className="btn btn-secondary"
                >
                  Clear pin
                </button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      {!readOnly && coords ? (
        <p className={styles.notice}>
          Default geofence preview · {DEFAULT_STORE_GEOFENCE_METRES} m radius. Drag the
          pin or edit the coordinates below.
        </p>
      ) : null}
      {lookupStatus && !readOnly ? (
        <p className={styles.notice} role="status">
          {lookupStatus}
        </p>
      ) : null}
    </div>
  );
}
