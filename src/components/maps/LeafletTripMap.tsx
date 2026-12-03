"use client";

import type { RouteLeg } from "@/modules/routing/domain";

import { useEffect, useRef, useState } from "react";
import * as leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import { INDIA_CENTER, PINNED_ZOOM } from "./pickerCoordinates";
import type { MappedTripStop } from "./TripPlannerMap";

export default function LeafletTripMap({
  stops,
  roadLegs,
  height,
}: {
  roadLegs?: readonly RouteLeg[];
  stops: readonly MappedTripStop[];
  height: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<leaflet.Map | null>(null);
  const [failed, setFailed] = useState(false);
  const [tilesUnavailable, setTilesUnavailable] = useState(false);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let resize: ResizeObserver | undefined;
    try {
      const view = leaflet.map(element, { scrollWheelZoom: false, worldCopyJump: true });
      map.current = view;
      view.setView(INDIA_CENTER, 5);
      const tiles = leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      });
      let loaded = false;
      tiles.on("loading", () => {
        loaded = false;
      });
      tiles.on("tileload", () => {
        loaded = true;
      });
      tiles.on("load", () => setTilesUnavailable(!loaded));
      tiles.addTo(view);
      resize = new ResizeObserver(() => view.invalidateSize({ pan: false }));
      resize.observe(element);
    } catch {
      setFailed(true);
    }
    return () => {
      resize?.disconnect();
      map.current?.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const view = map.current;
    if (!view || !stops.length) return;
    const layer = leaflet.layerGroup().addTo(view);
    const points: leaflet.LatLngTuple[] = [];
    for (const stop of stops) {
      const point: leaflet.LatLngTuple = [stop.latitude, stop.longitude];
      points.push(point);
      const number = document.createElement("span");
      number.textContent = String(stop.sequenceNumber);
      number.style.cssText =
        "display:grid;place-items:center;width:30px;height:30px;border:2px solid white;border-radius:50%;background:#216a85;color:white;font-weight:700;box-shadow:0 1px 5px #0005;";
      const popup = document.createElement("div");
      const heading = document.createElement("strong");
      heading.textContent = `Stop #${stop.sequenceNumber}: ${stop.storeName}`;
      const address = document.createElement("div");
      address.textContent = [stop.addressLine1, stop.city, stop.region]
        .filter(Boolean)
        .join(", ");
      const coords = document.createElement("div");
      coords.textContent = `${stop.latitude.toFixed(5)}, ${stop.longitude.toFixed(5)}`;
      popup.append(heading, address, coords);
      leaflet
        .marker(point, {
          title: heading.textContent,
          alt: heading.textContent,
          icon: leaflet.divIcon({
            html: number,
            className: "",
            iconSize: [30, 30],
            iconAnchor: [15, 15],
          }),
        })
        .bindPopup(popup)
        .addTo(layer);
      if (stop.geofenceRadiusMeters && stop.geofenceRadiusMeters > 0) {
        leaflet
          .circle(point, {
            radius: stop.geofenceRadiusMeters,
            color: "#216a85",
            fillOpacity: 0.12,
            interactive: false,
          })
          .addTo(layer);
      }
    }
    const firstPoint = points[0];
    if (points.length === 1 && firstPoint) {
      view.setView(firstPoint, PINNED_ZOOM, { animate: false });
    } else {
      if (roadLegs?.some((leg) => leg.geometry)) {
        for (const leg of roadLegs)
          if (leg.geometry)
            leaflet
              .polyline(
                leg.geometry.map(([lon, lat]) => [lat, lon] as leaflet.LatLngTuple),
                { color: "#216a85", weight: 4 }
              )
              .addTo(layer);
      } else
        leaflet
          .polyline(points, { color: "#216a85", weight: 3, dashArray: "6 6" })
          .addTo(layer);
      view.fitBounds(points, { padding: [30, 30], maxZoom: PINNED_ZOOM });
    }
    return () => {
      layer.remove();
    };
  }, [stops, roadLegs]);

  return (
    <>
      <div
        ref={container}
        hidden={failed}
        role="region"
        aria-label="OpenStreetMap planned store stops"
        style={{ width: "100%", height, backgroundColor: "#e5e7eb", zIndex: 0 }}
      />
      {failed || tilesUnavailable ? (
        <p className="card-meta" role="status" style={{ padding: "0.75rem" }}>
          Map imagery is unavailable. The saved store locations remain available.
        </p>
      ) : null}
    </>
  );
}
