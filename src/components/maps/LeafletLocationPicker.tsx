"use client";

import { useEffect, useRef, useState } from "react";
import * as leaflet from "leaflet";
import type { LeafletMouseEvent, Map, Marker } from "leaflet";
import "leaflet/dist/leaflet.css";
import { coordinatesFromMap, INDIA_CENTER, PINNED_ZOOM } from "./pickerCoordinates";
import type { PickerMapProps } from "./LocationPickerMap";
import styles from "./LocationPickerMap.module.css";

export default function LeafletLocationPicker({
  coords,
  onChange,
  height,
  zoom,
  readOnly,
}: PickerMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<Map>(null);
  const marker = useRef<Marker>(null);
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
    };
  }, [zoom]);

  useEffect(() => {
    const view = map.current;
    if (!view) return;
    if (!coords) {
      marker.current?.remove();
      marker.current = null;
      return;
    }

    const point = leaflet.latLng(coords.latitude, coords.longitude);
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
