"use client";

import type { RouteLeg } from "@/modules/routing/domain";

import type { ReactNode } from "react";
import { useMemo } from "react";
import dynamic from "next/dynamic";
import { Map, AlertTriangle } from "lucide-react";
import { validPickerCoordinates } from "./pickerCoordinates";

const LeafletTripMap = dynamic(() => import("./LeafletTripMap"), {
  ssr: false,
  loading: () => (
    <p role="status" className="card-meta">
      Loading OpenStreetMap…
    </p>
  ),
});

export interface TripMapStop {
  id?: string;
  sequenceNumber: number;
  storeName: string;
  city: string;
  region: string;
  addressLine1?: string;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusMeters?: number | null;
}

export type MappedTripStop = TripMapStop & { latitude: number; longitude: number };

export interface TripPlannerMapProps {
  roadLegs?: readonly RouteLeg[];
  stops: readonly TripMapStop[];
  height?: string;
  title?: string;
}

function hasCoordinates(stop: TripMapStop): stop is MappedTripStop {
  return validPickerCoordinates(stop.latitude, stop.longitude) !== null;
}

export function TripPlannerMap({
  stops,
  roadLegs,
  height = "340px",
  title = "Trip Route Map",
}: TripPlannerMapProps): ReactNode {
  const validStops = useMemo(
    () =>
      stops.filter(hasCoordinates).sort((a, b) => a.sequenceNumber - b.sequenceNumber),
    [stops]
  );
  const stopsMissingCoords = stops.filter((stop) => !hasCoordinates(stop));

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.5rem",
        borderRadius: "var(--radius-md)",
        border: "1px solid var(--border-strong)",
        overflow: "hidden",
        backgroundColor: "var(--bg-surface)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "0.5rem 0.75rem",
          backgroundColor: "var(--bg-subtle, #f8fafc)",
          borderBottom: "1px solid var(--border-subtle, #e2e8f0)",
          fontSize: "0.8125rem",
        }}
      >
        <span
          style={{
            fontWeight: 600,
            display: "inline-flex",
            alignItems: "center",
            gap: "0.35rem",
          }}
        >
          <Map size={14} className="text-[#216A85] shrink-0" aria-hidden="true" />
          <span>
            {title} ({validStops.length} mapped / {stops.length} total)
          </span>
        </span>
        <span className="card-meta" style={{ fontSize: "0.75rem" }}>
          Click markers for stop details
        </span>
      </div>

      {validStops.length > 0 ? (
        <LeafletTripMap roadLegs={roadLegs} stops={validStops} height={height} />
      ) : (
        <p className="card-meta" style={{ padding: "0.75rem" }}>
          No mapped store stops yet.
        </p>
      )}
      {validStops.length > 1 ? (
        <p className="card-meta" style={{ padding: "0 0.75rem" }}>
          {roadLegs?.some((l) => l.geometry)
            ? "Road route between stores · Powered by Geoapify · OpenStreetMap"
            : "Dashed lines show planned stop order, not road directions or employee movements."}
        </p>
      ) : null}

      {stopsMissingCoords.length > 0 ? (
        <div
          role="status"
          style={{
            padding: "0.5rem 0.75rem",
            backgroundColor: "var(--status-warning-bg, #fffbeb)",
            borderTop: "1px solid var(--status-warning-border, #fef3c7)",
            fontSize: "0.75rem",
            color: "var(--status-warning-text, #92400e)",
            display: "flex",
            alignItems: "flex-start",
            gap: "0.35rem",
          }}
        >
          <AlertTriangle
            size={14}
            className="shrink-0 mt-0.5 text-amber-700"
            aria-hidden="true"
          />
          <div>
            <strong>{stopsMissingCoords.length} stop(s) lack coordinates</strong> and
            cannot be rendered on the map:{" "}
            {stopsMissingCoords
              .map((s) => `Stop #${s.sequenceNumber} (${s.storeName})`)
              .join(", ")}
            .
          </div>
        </div>
      ) : null}
    </div>
  );
}
