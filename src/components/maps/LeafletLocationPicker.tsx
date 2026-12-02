"use client";

import { useEffect, useRef, useState } from "react";
import * as leaflet from "leaflet";
import type { Circle, LeafletMouseEvent, Map, Marker } from "leaflet";
import "leaflet/dist/leaflet.css";
import { coordinatesFromMap, INDIA_CENTER, PINNED_ZOOM } from "./pickerCoordinates";
import type { PickerMapProps } from "./LocationPickerMap";
import { DEFAULT_STORE_GEOFENCE_METRES } from "@/modules/stores/location";
import styles from "./LocationPickerMap.module.css";

export default function LeafletLocationPicker({
  coords,
  onChange,
  height,
  zoom,
  readOnly,
  results,
  onSelect,
}: PickerMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<Map>(null);
  const marker = useRef<Marker>(null);
  const geofence = useRef<Circle>(null);
  const select = useRef(onSelect);
  useEffect(() => {
    select.current = onSelect;
  }, [onSelect]);
  const latest = useRef({ coords, onChange, readOnly });
  const [mapError, setMapError] = useState(false);
  const [tilesUnavailable, setTilesUnavailable] = useState(false);

  useEffect(() => {
    latest.current = { coords, onChange, readOnly };
  }, [coords, onChange, readOnly]);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let resize: ResizeObserver | undefined;
    try {
      const current = latest.current.coords;
      const view = leaflet
        .map(element, {
          scrollWheelZoom: false,
          worldCopyJump: true,
        })
        .setView(
          current ? [current.latitude, current.longitude] : INDIA_CENTER,
          current ? PINNED_ZOOM : zoom
        );
      map.current = view;
      const tiles = leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      });
      let loadedTile = false;
      tiles.on("loading", () => {
        loadedTile = false;
      });
      tiles.on("tileload", () => {
        loadedTile = true;
      });
      tiles.on("load", () => setTilesUnavailable(!loadedTile));
      tiles.addTo(view);
      view.on("click", ({ latlng }: LeafletMouseEvent) => {
        if (!latest.current.readOnly) {
          latest.current.onChange(coordinatesFromMap(latlng.lat, latlng.lng));
        }
      });
      resize = new ResizeObserver(() => view.invalidateSize({ pan: false }));
      resize.observe(element);
    } catch {
      setMapError(true);
    }
    return () => {
      resize?.disconnect();
      map.current?.remove();
      map.current = null;
      marker.current = null;
      geofence.current = null;
    };
  }, [zoom]);

  useEffect(() => {
    const view = map.current;
    if (!view) return;
    if (!coords) {
      marker.current?.remove();
      marker.current = null;
      geofence.current?.remove();
      geofence.current = null;
      return;
    }

    const point = leaflet.latLng(coords.latitude, coords.longitude);
    if (!geofence.current) {
      geofence.current = leaflet
        .circle(point, {
          radius: DEFAULT_STORE_GEOFENCE_METRES,
          color: "#216a85",
          weight: 2,
          fillOpacity: 0.15,
          interactive: false,
        })
        .addTo(view);
    } else {
      geofence.current.setLatLng(point);
    }
    if (!marker.current) {
      const pin = leaflet
        .marker(point, {
          icon: leaflet.divIcon({
            className: styles.marker,
            iconSize: [24, 24],
            iconAnchor: [12, 24],
          }),
          draggable: !readOnly,
          title: readOnly ? "Store location" : "Store location. Drag to adjust.",
        })
        .addTo(view);
      pin.on("dragend", () => {
        const { lat, lng } = pin.getLatLng();
        if (!latest.current.readOnly)
          latest.current.onChange(coordinatesFromMap(lat, lng));
      });
      marker.current = pin;
      view.setView(point, Math.max(PINNED_ZOOM, view.getZoom()), { animate: false });
    } else {
      marker.current.setLatLng(point);
      view.panInside(point, { padding: [24, 24], animate: false });
    }
  }, [coords, readOnly, zoom]);

  useEffect(() => {
    const view = map.current;
    if (!view || results.length === 0 || readOnly) return;
    const layer = leaflet.layerGroup().addTo(view);
    for (const result of results) {
      leaflet
        .marker([result.latitude, result.longitude], {
          title: result.name,
          alt: result.name,
          icon: leaflet.divIcon({ className: styles.resultMarker, iconSize: [18, 18] }),
        })
        .addTo(layer)
        .on("click", () => {
          select.current?.(result);
          view.setView([result.latitude, result.longitude], PINNED_ZOOM, {
            animate: false,
          });
        });
    }
    view.fitBounds(
      results.map(({ latitude, longitude }) => [latitude, longitude]),
      {
        padding: [24, 24],
        maxZoom: PINNED_ZOOM,
        animate: false,
      }
    );
    return () => {
      layer.remove();
    };
  }, [results, readOnly, zoom]);

  return (
    <>
      <div
        className={styles.map}
        ref={container}
        style={{ height }}
        hidden={mapError}
        role="region"
        aria-label="OpenStreetMap location picker"
      />
      {mapError || tilesUnavailable ? (
        <p className={styles.notice} role="status">
          Map imagery is unavailable.{" "}
          {readOnly
            ? "See the saved coordinates below."
            : "You can still enter coordinates below."}
        </p>
      ) : null}
    </>
  );
}
