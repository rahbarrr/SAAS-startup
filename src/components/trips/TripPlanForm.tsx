"use client";

import Link from "next/link";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { AlertTriangle, Check, MapPin, Trash2 } from "lucide-react";
import { TripPlannerMap } from "@/components/maps";
import { ErrorState } from "@/components/ui/States";
import { getApprovalStatusDescriptor, StatusBadge } from "@/components/ui/StatusBadge";
import { createInFlightActionGuard } from "@/lib/ux/formatting-and-resilience";
import type { TripStatus } from "@/modules/trips/domain";

export interface AvailableStoreOption {
  id: string;
  name: string;
  region: string;
  city: string;
  active: boolean;
  addressLine1?: string;
  countryCode?: string;
  latitude?: number | null;
  longitude?: number | null;
}

export interface EditableStopItem {
  storeId: string;
  plannedAt: string;
  serviceMinutes?: number | null;
}

export interface TripPlanFormProps {
  activeOrgId: string;
  tripId?: string;
  assignedTripUpdatedAt?: string;
  assignees?: readonly { id: string; label: string }[];
  mode: "create" | "edit";
  initialTitle?: string;
  initialPurpose?: string;
  initialStartLocation?: string;
  initialOrigin?: { latitude: number; longitude: number } | null;
  initialTravelMode?: string;
  initialDestinationCity?: string;
  initialStartDate?: string;
  initialEndDate?: string;
  initialStatus?: TripStatus;
  initialStops?: readonly EditableStopItem[];
  availableStores?: readonly AvailableStoreOption[];
}

export function TripPlanForm({
  activeOrgId,
  tripId,
  assignedTripUpdatedAt,
  assignees,
  mode,
  initialTitle = "",
  initialPurpose = "",
  initialStartLocation = "",
  initialOrigin,
  initialTravelMode = "",
  initialDestinationCity = "",
  initialStartDate = new Date().toISOString().slice(0, 10),
  initialEndDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10),
  initialStatus = "draft",
  initialStops = [],
  availableStores = [],
}: TripPlanFormProps): ReactNode {
  const assigning = mode === "create" && assignees !== undefined;
  const [employeeId, setEmployeeId] = useState("");
  const [travelMode, setTravelMode] = useState(initialTravelMode);
  const [title, setTitle] = useState(initialTitle);
  const [purpose, setPurpose] = useState(initialPurpose);
  const [originLatitude, setOriginLatitude] = useState(
    initialOrigin?.latitude.toString() ?? ""
  );
  const [originLongitude, setOriginLongitude] = useState(
    initialOrigin?.longitude.toString() ?? ""
  );
  const [startLocation, setStartLocation] = useState(initialStartLocation);
  const [destinationCity, setDestinationCity] = useState(initialDestinationCity);
  const [startDate, setStartDate] = useState(initialStartDate);
  const [endDate, setEndDate] = useState(initialEndDate);
  const [status] = useState<TripStatus>(initialStatus);
  const [stops, setStops] = useState<EditableStopItem[]>([...initialStops]);
  const [selectedStoreId, setSelectedStoreId] = useState(
    availableStores.find((s) => s.active)?.id ?? ""
  );

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);

  const activeStores = availableStores.filter((s) => s.active);
  const normalizedDestination = destinationCity.trim().toLocaleLowerCase();
  const destinationStores = normalizedDestination
    ? activeStores.filter(
        (store) => store.city.trim().toLocaleLowerCase() === normalizedDestination
      )
    : [];
  const [actionGuard] = useState(createInFlightActionGuard);

  useEffect(() => {
    if (destinationStores.length === 0) {
      setSelectedStoreId("");
      return;
    }
    if (!destinationStores.some((s) => s.id === selectedStoreId)) {
      setSelectedStoreId(destinationStores[0]?.id ?? "");
    }
  }, [destinationStores, selectedStoreId]);

  function handleAddStop() {
    setError(null);
    setConfirmation(null);

    if (!selectedStoreId) {
      setError("Please select an active store to add.");
      return;
    }

    if (stops.some((s) => s.storeId === selectedStoreId)) {
      setError("Duplicate store stop: this store is already in your trip stop list.");
      return;
    }

    setStops((prev) => [...prev, { storeId: selectedStoreId, plannedAt: "" }]);
  }

  function handleMoveStop(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= stops.length) {
      return;
    }
    setStops((prev) => {
      const next = [...prev];
      const current = next[index];
      const target = next[targetIndex];
      if (!current || !target) return prev;
      next[index] = target;
      next[targetIndex] = current;
      return next;
    });
  }

  function handleRemoveStop(index: number) {
    setStops((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function handleSaveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setConfirmation(null);

    if (title.trim().length < 2) {
      setError("Trip title must be at least 2 characters.");
      return;
    }

    if (Boolean(originLatitude) !== Boolean(originLongitude)) {
      setError("Enter both origin coordinates to enable departure verification.");
      return;
    }
    if (startLocation.trim().length < 2 || destinationCity.trim().length < 2) {
      setError("Add a clear starting location and destination city.");
      return;
    }

    if (purpose.trim().length < 3) {
      setError("Please describe the operational purpose (at least 3 characters).");
      return;
    }

    if (endDate < startDate) {
      setError("End date must be on or after the start date.");
      return;
    }

    if (stops.length === 0) {
      setError("Please add at least one planned store stop to the trip.");
      return;
    }

    const stopsOutsideDestination = stops.filter((stop) => {
      const store = availableStores.find((item) => item.id === stop.storeId);
      return !store || store.city.trim().toLocaleLowerCase() !== normalizedDestination;
    });
    if (stopsOutsideDestination.length > 0) {
      setError(
        "One or more planned stores are outside the destination city. Remove those stops or update the destination before saving."
      );
      return;
    }

    if (!actionGuard.tryAcquire()) return;
    setIsSubmitting(true);

    try {
      const endpoint =
        mode === "create"
          ? `/api/orgs/${activeOrgId}/trips${assigning ? "/assign" : ""}`
          : `/api/orgs/${activeOrgId}/trips/${tripId}${assignedTripUpdatedAt ? "/lifecycle" : ""}`;
      const method = mode === "create" || assignedTripUpdatedAt ? "POST" : "PATCH";

      const plan = {
        title: title.trim(),
        purpose: purpose.trim(),
        travelMode: travelMode || null,
        startLocation: startLocation.trim(),
        origin:
          (travelMode === "car" || travelMode === "bus") &&
          originLatitude &&
          originLongitude
            ? {
                latitude: Number(originLatitude),
                longitude: Number(originLongitude),
              }
            : null,
        destinationCity: destinationCity.trim(),
        startDate,
        endDate,
        stops: stops.map((s, idx) => ({
          storeId: s.storeId,
          sequenceNumber: idx + 1,
          plannedAt: s.plannedAt || null,
          serviceMinutes: s.serviceMinutes ?? null,
        })),
      };
      const res = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          assignedTripUpdatedAt
            ? { action: "edit", expectedUpdatedAt: assignedTripUpdatedAt, plan }
            : assigning
              ? { employeeId, plan }
              : plan
        ),
      });

      const payload = (await res.json()) as {
        data?: { id: string; trip?: { id: string } };
        error?: { message: string };
      };

      if (!res.ok || payload.error) {
        throw new Error(payload.error?.message || "Failed to save field trip.");
      }

      const savedTripId = payload.data?.id || payload.data?.trip?.id || tripId;
      setConfirmation(
        assigning
          ? `Trip "${title.trim()}" assigned successfully. Redirecting…`
          : mode === "create"
            ? `Draft trip "${title.trim()}" created successfully. Redirecting…`
            : `Trip "${title.trim()}" updated successfully. Redirecting…`
      );

      if (savedTripId) {
        setTimeout(() => {
          window.location.assign(`/trips/${savedTripId}`);
        }, 500);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "An unexpected error occurred while saving the trip."
      );
    } finally {
      setIsSubmitting(false);
      actionGuard.release();
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
      <section className="page-header">
        <div>
          <Link
            href="/trips"
            className="card-meta"
            style={{ display: "inline-block", marginBottom: "0.5rem" }}
          >
            ← Back to Field Trips
          </Link>
          <h1 className="page-title">
            {assigning
              ? "Assign a trip"
              : mode === "create"
                ? "Plan a trip"
                : "Edit trip"}
          </h1>
          <p className="card-meta">
            {assigning
              ? "Choose an employee on your team, trip dates and stops."
              : assignedTripUpdatedAt
                ? "Update trip details and planned stops before the employee starts."
                : "Choose your dates and stops, then save a draft or submit it for review."}
          </p>
        </div>
        {!assigning && <StatusBadge descriptor={getApprovalStatusDescriptor(status)} />}
      </section>

      {status === "approved" ? (
        <div
          role="status"
          className="state-panel"
          style={{
            padding: "0.875rem 1.25rem",
            textAlign: "left",
            borderColor: "var(--status-warning-border)",
            backgroundColor: "var(--status-warning-bg)",
          }}
        >
          <strong>Re-Approval Policy:</strong> Saving changes to an approved trip resets
          its status to <strong>Draft</strong>, requires a new manager approval cycle, and
          records a <code>trip_reopened_for_edit</code> event in the audit trail.
        </div>
      ) : null}

      {error ? (
        <ErrorState
          title="Trip validation failed"
          message={error}
          onRetry={() => setError(null)}
        />
      ) : null}

      {confirmation ? (
        <div
          role="status"
          aria-live="polite"
          className="state-panel"
          style={{
            padding: "0.875rem 1.25rem",
            textAlign: "left",
            backgroundColor: "var(--color-success-subtle, #ecfdf5)",
            border: "1px solid var(--color-success-border, #a7f3d0)",
          }}
        >
          <strong>{confirmation}</strong>
        </div>
      ) : null}

      <form
        onSubmit={handleSaveDraft}
        className="card"
        style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}
      >
        {assigning && (
          <label>
            Assigned employee
            <select
              required
              value={employeeId}
              onChange={(event) => setEmployeeId(event.target.value)}
            >
              <option value="">
                {assignees?.length
                  ? "Select an employee"
                  : "No active employees are assigned to your team"}
              </option>
              {assignees?.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Intercity travel mode
          <select value={travelMode} onChange={(e) => setTravelMode(e.target.value)}>
            <option value="">Unspecified</option>
            <option value="car">Car</option>
            <option value="bus">Bus</option>
            <option value="train">Train</option>
            <option value="flight">Flight</option>
            <option value="other">Other</option>
          </select>
        </label>

        <div className="card-grid">
          <div>
            <label
              htmlFor="trip-title"
              style={{
                display: "block",
                fontWeight: 600,
                marginBottom: "0.25rem",
              }}
            >
              Trip Title *
            </label>
            <input
              id="trip-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Q4 Endcap Audit — Downtown"
              style={{
                width: "100%",
                padding: "0.5rem 0.75rem",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--border-strong)",
              }}
            />
          </div>

          <div>
            <label
              htmlFor="trip-purpose"
              style={{
                display: "block",
                fontWeight: 600,
                marginBottom: "0.25rem",
              }}
            >
              Operational Purpose *
            </label>
            <input
              id="trip-purpose"
              type="text"
              required
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="e.g. Verify display compliance and restock levels"
              style={{
                width: "100%",
                padding: "0.5rem 0.75rem",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--border-strong)",
              }}
            />
          </div>
        </div>

        <section
          aria-labelledby="journey-heading"
          style={{
            padding: "1.25rem",
            borderRadius: "var(--radius-lg, 12px)",
            border: "1px solid var(--border-default)",
            background: "var(--bg-subtle, #f8fafc)",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: ".75rem",
              flexWrap: "wrap",
              marginBottom: "1rem",
            }}
          >
            <div>
              <h2
                id="journey-heading"
                style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 600 }}
              >
                Journey details
              </h2>
              <p className="card-meta" style={{ margin: ".25rem 0 0" }}>
                Define where the employee starts and which city they will cover.
              </p>
            </div>
            <span
              className="card-meta"
              style={{
                border: "1px solid var(--border-default)",
                borderRadius: "var(--radius-sm, 6px)",
                padding: ".25rem .5rem",
                fontSize: "0.75rem",
                fontWeight: 600,
                color: "var(--text-secondary)",
              }}
            >
              Route details
            </span>
          </div>
          <div className="card-grid">
            <div>
              <label
                htmlFor="start-location"
                style={{
                  display: "block",
                  fontWeight: 600,
                  marginBottom: ".35rem",
                }}
              >
                Starting point *
              </label>
              <input
                id="start-location"
                type="text"
                required
                maxLength={200}
                value={startLocation}
                onChange={(e) => setStartLocation(e.target.value)}
                placeholder="e.g. Regional office, Patna / Home, Saharsa"
                style={{
                  width: "100%",
                  padding: ".625rem .75rem",
                  borderRadius: "var(--radius-md)",
                  border: "1px solid var(--border-strong)",
                }}
              />
              <p className="card-meta" style={{ margin: ".35rem 0 0" }}>
                Office, home, warehouse or another agreed starting point.
              </p>
              {(travelMode === "car" || travelMode === "bus") && (
                <fieldset>
                  <legend>Origin boundary (optional)</legend>
                  <p className="card-meta">
                    Set the center of the 150 m departure boundary for this road trip.
                  </p>
                  <label>
                    Latitude{" "}
                    <input
                      type="number"
                      step="any"
                      min={-90}
                      max={90}
                      value={originLatitude}
                      onChange={(e) => setOriginLatitude(e.target.value)}
                    />
                  </label>
                  <label>
                    Longitude{" "}
                    <input
                      type="number"
                      step="any"
                      min={-180}
                      max={180}
                      value={originLongitude}
                      onChange={(e) => setOriginLongitude(e.target.value)}
                    />
                  </label>
                </fieldset>
              )}
            </div>
            <div>
              <label
                htmlFor="destination-city"
                style={{
                  display: "block",
                  fontWeight: 600,
                  marginBottom: ".35rem",
                }}
              >
                Destination city / area *
              </label>
              <input
                id="destination-city"
                type="text"
                required
                maxLength={120}
                value={destinationCity}
                onChange={(e) => setDestinationCity(e.target.value)}
                placeholder="e.g. Muzaffarpur, Bihar"
                style={{
                  width: "100%",
                  padding: ".625rem .75rem",
                  borderRadius: "var(--radius-md)",
                  border: "1px solid var(--border-strong)",
                }}
              />
              <p className="card-meta" style={{ margin: ".35rem 0 0" }}>
                Primary city or territory where planned store visits will happen.
              </p>
            </div>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: ".5rem",
              flexWrap: "wrap",
              marginTop: "1rem",
              padding: ".75rem 1rem",
              background: "var(--bg-surface, #fff)",
              borderRadius: "var(--radius-md, 8px)",
              border: "1px solid var(--border-default)",
            }}
          >
            <MapPin
              size={16}
              aria-hidden="true"
              style={{ color: "var(--brand-primary)" }}
            />
            <strong style={{ fontSize: ".875rem" }}>
              {startLocation.trim() || "Starting point"}
            </strong>
            <span style={{ color: "var(--text-muted)" }}>→</span>
            <strong style={{ fontSize: ".875rem" }}>
              {destinationCity.trim() || "Destination city"}
            </strong>
          </div>
        </section>

        <div className="card-grid">
          <div>
            <label
              htmlFor="start-date"
              style={{
                display: "block",
                fontWeight: 600,
                marginBottom: "0.25rem",
              }}
            >
              Start Date (YYYY-MM-DD) *
            </label>
            <input
              id="start-date"
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              style={{
                width: "100%",
                padding: "0.5rem 0.75rem",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--border-strong)",
              }}
            />
          </div>

          <div>
            <label
              htmlFor="end-date"
              style={{
                display: "block",
                fontWeight: 600,
                marginBottom: "0.25rem",
              }}
            >
              End Date (YYYY-MM-DD) *
            </label>
            <input
              id="end-date"
              type="date"
              required
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              style={{
                width: "100%",
                padding: "0.5rem 0.75rem",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--border-strong)",
              }}
            />
          </div>
        </div>

        <section aria-labelledby="stops-builder-heading" style={{ marginTop: "0.5rem" }}>
          <h2
            id="stops-builder-heading"
            style={{ margin: "0 0 0.5rem", fontSize: "1.125rem" }}
          >
            Planned Store Visits ({stops.length})
          </h2>
          <p className="card-meta" style={{ margin: "0 0 0.75rem" }}>
            Add the stores you will visit in this destination, then arrange them in travel
            order.
          </p>

          <div
            style={{
              display: "flex",
              gap: "0.5rem",
              flexWrap: "wrap",
              marginBottom: "1rem",
            }}
          >
            <select
              aria-label="Select store to add"
              value={selectedStoreId}
              disabled={!normalizedDestination || destinationStores.length === 0}
              onChange={(e) => setSelectedStoreId(e.target.value)}
              style={{
                flex: "1 1 15rem",
                padding: "0.5rem 0.75rem",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--border-strong)",
                backgroundColor: "var(--bg-surface)",
              }}
            >
              {!normalizedDestination ? (
                <option value="">Enter a destination city first</option>
              ) : destinationStores.length === 0 ? (
                <option value="">No active stores in {destinationCity.trim()}</option>
              ) : (
                <option value="">Choose a store in {destinationCity.trim()}</option>
              )}
              {destinationStores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name} ({store.city}, {store.region})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleAddStop}
              disabled={!selectedStoreId || destinationStores.length === 0}
              className="btn btn-secondary"
            >
              + Add Store Stop
            </button>
          </div>

          {stops.length > 0 ? (
            <div style={{ marginBottom: "1rem" }}>
              <TripPlannerMap
                stops={stops.map((stop, idx) => {
                  const store = availableStores.find((s) => s.id === stop.storeId);
                  return {
                    id: stop.storeId,
                    sequenceNumber: idx + 1,
                    storeName: store?.name ?? stop.storeId,
                    city: store?.city ?? "",
                    region: store?.region ?? "",
                    addressLine1: store?.addressLine1,
                    latitude: store?.latitude ?? null,
                    longitude: store?.longitude ?? null,
                  };
                })}
              />
            </div>
          ) : null}

          {stops.length === 0 ? (
            <div
              style={{
                padding: "1rem",
                borderRadius: "var(--radius-md)",
                border: "1px dashed var(--border-strong)",
                textAlign: "center",
                color: "var(--text-muted)",
              }}
            >
              {normalizedDestination
                ? destinationStores.length > 0
                  ? `No store visits added yet. Choose a store in ${destinationCity.trim()} to build the itinerary.`
                  : `No active stores found in ${destinationCity.trim()}. Add or update stores in Store Management, then return here.`
                : "Enter a destination city above to see matching active stores."}
            </div>
          ) : (
            <ol
              style={{
                margin: 0,
                padding: 0,
                listStyle: "none",
                display: "flex",
                flexDirection: "column",
                gap: "0.5rem",
              }}
            >
              {stops.map((stop, idx) => {
                const store = availableStores.find((s) => s.id === stop.storeId);
                const lat = store?.latitude;
                const lng = store?.longitude;
                const hasCoords = typeof lat === "number" && typeof lng === "number";
                return (
                  <li
                    key={stop.storeId}
                    style={{
                      flexWrap: "wrap",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "0.75rem 1rem",
                      borderRadius: "var(--radius-md)",
                      backgroundColor: "var(--bg-subtle, #f9fafb)",
                      border: "1px solid var(--border-default, #e5e7eb)",
                      gap: "0.5rem",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.2rem",
                      }}
                    >
                      <label className="card-meta">
                        Planned arrival (UTC)
                        <input
                          type="datetime-local"
                          value={
                            stop.plannedAt
                              ? new Date(stop.plannedAt).toISOString().slice(0, 16)
                              : ""
                          }
                          onChange={(e) => {
                            const value = e.target.value;
                            setStops((items) =>
                              items.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      plannedAt: value
                                        ? new Date(value + "Z").toISOString()
                                        : "",
                                    }
                                  : item
                              )
                            );
                          }}
                        />
                      </label>
                      <label className="card-meta">
                        Service time (minutes)
                        <input
                          type="number"
                          min={1}
                          max={1440}
                          value={stop.serviceMinutes ?? ""}
                          onChange={(e) => {
                            const value = e.target.value;
                            setStops((items) =>
                              items.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      serviceMinutes: value ? Number(value) : null,
                                    }
                                  : item
                              )
                            );
                          }}
                        />
                      </label>
                      <div>
                        <strong>Stop #{idx + 1}:</strong> {store?.name ?? stop.storeId}
                        <span className="card-meta" style={{ marginLeft: "0.5rem" }}>
                          ({store?.city ?? "Store"}, {store?.region ?? ""})
                        </span>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "0.5rem",
                          flexWrap: "wrap",
                        }}
                      >
                        {store?.addressLine1 ? (
                          <span className="card-meta" style={{ fontSize: "0.75rem" }}>
                            {store.addressLine1}
                          </span>
                        ) : null}
                        {hasCoords ? (
                          <span
                            style={{
                              fontSize: "0.6875rem",
                              fontWeight: 600,
                              color: "var(--color-success-text, #166534)",
                              backgroundColor: "var(--color-success-subtle, #ecfdf5)",
                              padding: "0.125rem 0.45rem",
                              borderRadius: "9999px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.25rem",
                            }}
                          >
                            <Check size={11} strokeWidth={2.5} aria-hidden="true" />
                            <span>
                              ({lat.toFixed(4)}, {lng.toFixed(4)})
                            </span>
                          </span>
                        ) : (
                          <span
                            style={{
                              fontSize: "0.6875rem",
                              fontWeight: 600,
                              color: "var(--status-warning-text, #92400e)",
                              backgroundColor: "var(--status-warning-bg, #fffbeb)",
                              border: "1px solid var(--status-warning-border, #fef3c7)",
                              padding: "0.125rem 0.45rem",
                              borderRadius: "9999px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.25rem",
                            }}
                          >
                            <AlertTriangle
                              size={11}
                              strokeWidth={2.5}
                              aria-hidden="true"
                            />
                            <span>Missing Coordinates</span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div
                      style={{
                        display: "flex",
                        gap: "0.375rem",
                        flexShrink: 0,
                        alignItems: "center",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => handleMoveStop(idx, -1)}
                        disabled={idx === 0}
                        aria-label={`Move stop ${idx + 1} up`}
                        className="btn btn-secondary"
                        style={{
                          width: "var(--touch-target-min, 2.75rem)",
                          height: "var(--touch-target-min, 2.75rem)",
                          minWidth: "var(--touch-target-min, 2.75rem)",
                          minHeight: "var(--touch-target-min, 2.75rem)",
                          padding: 0,
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        ▲
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveStop(idx, 1)}
                        disabled={idx === stops.length - 1}
                        aria-label={`Move stop ${idx + 1} down`}
                        className="btn btn-secondary"
                        style={{
                          width: "var(--touch-target-min, 2.75rem)",
                          height: "var(--touch-target-min, 2.75rem)",
                          minWidth: "var(--touch-target-min, 2.75rem)",
                          minHeight: "var(--touch-target-min, 2.75rem)",
                          padding: 0,
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        ▼
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveStop(idx)}
                        aria-label={`Remove stop ${idx + 1}`}
                        className="btn btn-danger"
                        style={{
                          width: "var(--touch-target-min, 2.75rem)",
                          height: "var(--touch-target-min, 2.75rem)",
                          minWidth: "var(--touch-target-min, 2.75rem)",
                          minHeight: "var(--touch-target-min, 2.75rem)",
                          padding: 0,
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <div className="form-sticky-actions">
          <button
            type="submit"
            disabled={isSubmitting || stops.length === 0 || (assigning && !employeeId)}
            className="btn btn-primary"
            style={{ minHeight: "44px" }}
          >
            {isSubmitting
              ? assigning
                ? "Assigning Trip…"
                : "Saving Trip…"
              : assigning
                ? "Assign Trip"
                : mode === "create"
                  ? "Save Trip Draft"
                  : "Save Changes"}
          </button>
          <Link
            href="/trips"
            className="btn btn-secondary"
            style={{
              minHeight: "44px",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
