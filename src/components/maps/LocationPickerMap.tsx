"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, type ReactNode } from "react";
import { MapPin } from "lucide-react";
import {
  coordinatesFromMap,
  INDIA_CENTER,
  PINNED_ZOOM,
  validPickerCoordinates,
  type PickerCoordinates,
} from "./pickerCoordinates";
import { reportGoogleMapsFailure, useGoogleMaps } from "./useGoogleMaps";
import styles from "./LocationPickerMap.module.css";

const LeafletLocationPicker = dynamic(() => import("./LeafletLocationPicker"), {
  ssr: false,
  loading: () => (
    <p className={styles.notice} role="status">
      Loading OpenStreetMap…
    </p>
  ),
});

export interface LocationPickerMapProps {
  latitude: number | null;
  longitude: number | null;
  onChange: (coords: PickerCoordinates | null) => void;
  height?: string;
  zoom?: number;
  readOnly?: boolean;
}

export interface PickerMapProps {
  coords: PickerCoordinates | null;
  onChange: LocationPickerMapProps["onChange"];
  height: string;
  zoom: number;
  readOnly: boolean;
}

function GoogleLocationPicker({
  coords,
  onChange,
  height,
  zoom,
  readOnly,
  google,
}: PickerMapProps & { google: typeof globalThis.google }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<google.maps.Map>(null);
  const marker = useRef<google.maps.Marker>(null);
  const latest = useRef({ coords, onChange, readOnly });

  useEffect(() => {
    latest.current = { coords, onChange, readOnly };
  }, [coords, onChange, readOnly]);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let observer: MutationObserver | undefined;
    let timeout: number | undefined;
    try {
      const initial = latest.current.coords;
      observer = new MutationObserver(() => {
        // Google's billing dialog can appear after tiles load without gm_authFailure.
        if (
          element.querySelector(
            '.gm-err-container, a[href="http://g.co/dev/maps-no-account"], a[href="https://g.co/dev/maps-no-account"]'
          )
        ) {
          reportGoogleMapsFailure("AUTH_CALLBACK");
        }
      });
      observer.observe(element, { childList: true, subtree: true });

      const view = new google.maps.Map(element, {
        center: initial
          ? { lat: initial.latitude, lng: initial.longitude }
          : INDIA_CENTER,
        zoom: initial ? PINNED_ZOOM : zoom,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        gestureHandling: "cooperative",
      });
      map.current = view;
      timeout = window.setTimeout(reportGoogleMapsFailure, 12000);
      google.maps.event.addListenerOnce(view, "tilesloaded", () =>
        window.clearTimeout(timeout)
      );
      view.addListener("click", ({ latLng }: google.maps.MapMouseEvent) => {
        if (latLng && !latest.current.readOnly) {
          latest.current.onChange(coordinatesFromMap(latLng.lat(), latLng.lng()));
        }
      });
    } catch (error) {
      reportGoogleMapsFailure(error);
    }

    return () => {
      observer?.disconnect();
      window.clearTimeout(timeout);
      if (map.current) google.maps.event.clearInstanceListeners(map.current);
      if (marker.current) {
        google.maps.event.clearInstanceListeners(marker.current);
        marker.current.setMap(null);
      }
      marker.current = null;
      map.current = null;
    };
  }, [google, zoom]);

  useEffect(() => {
    const view = map.current;
    if (!view) return;
    try {
      if (!coords) {
        if (marker.current) {
          google.maps.event.clearInstanceListeners(marker.current);
          marker.current.setMap(null);
          marker.current = null;
        }
        return;
      }
      const position = { lat: coords.latitude, lng: coords.longitude };
      if (!marker.current) {
        const pin = new google.maps.Marker({
          position,
          map: view,
          draggable: !readOnly,
          title: "Store location",
        });
        pin.addListener("dragend", () => {
          const point = pin.getPosition();
          if (point && !latest.current.readOnly) {
            latest.current.onChange(coordinatesFromMap(point.lat(), point.lng()));
          }
        });
        marker.current = pin;
        view.setZoom(Math.max(PINNED_ZOOM, view.getZoom() ?? 0));
      } else {
        marker.current.setPosition(position);
      }
      view.setCenter(position);
    } catch (error) {
      reportGoogleMapsFailure(error);
    }
  }, [coords, google, readOnly]);

  return (
    <div
      className={styles.map}
      ref={container}
      style={{ height }}
      role="region"
      aria-label="Google Maps location picker"
    />
  );
}

export function LocationPickerMap({
  latitude,
  longitude,
  onChange,
  height = "260px",
  zoom = 5,
  readOnly = false,
}: LocationPickerMapProps): ReactNode {
  const { status, error, google } = useGoogleMaps();
  const coords = validPickerCoordinates(latitude, longitude);
  const props = { coords, onChange, height, zoom, readOnly };

  return (
    <div className={styles.picker}>
      {status === "loading" ? (
        <p className={styles.notice} role="status">
          Loading location map…
        </p>
      ) : google ? (
        <GoogleLocationPicker {...props} google={google} />
      ) : (
        <>
          <p className={styles.notice} role="status">
            {error ? `${error} Using OpenStreetMap.` : "Map provided by OpenStreetMap."}
          </p>
          <LeafletLocationPicker {...props} />
        </>
      )}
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
                : "Tap the map or enter coordinates below."}
            </span>
          )}
        </span>
        {coords && !readOnly ? (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="btn btn-secondary"
          >
            Clear pin
          </button>
        ) : null}
      </div>
      {!readOnly && coords ? (
        <p className={styles.notice}>Drag the pin or edit the coordinates below.</p>
      ) : null}
    </div>
  );
}
