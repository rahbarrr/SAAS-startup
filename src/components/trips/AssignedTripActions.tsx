"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { OrgRole } from "@/modules/tenancy/domain";
import type { TripDetail } from "@/modules/trips/domain";

type SharedPoint = { latitude: number; longitude: number; sharedAt: string };

async function send(url: string, body: Record<string, unknown>, method = "POST") {
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!response.ok)
    throw new Error(payload.error?.message ?? "Unable to complete this action.");
  return payload.data;
}

function readDevicePosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Device location is unavailable."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      resolve,
      () => {
        reject(
          new Error("Location is unavailable. Check device permission and try again.")
        );
      },
      { maximumAge: 0, timeout: 10000, enableHighAccuracy: true }
    );
  });
}

export function AssignedTripActions({
  detail,
  orgId,
  role,
  isOwner,
  visits,
}: {
  detail: TripDetail;
  orgId: string;
  role: OrgRole;
  isOwner: boolean;
  visits: Record<string, { id: string; status: string }>;
}) {
  const { trip, stops, auditEvents } = detail;
  const [note, setNote] = useState("");
  const [stopId, setStopId] = useState("");
  const [plannedAt, setPlannedAt] = useState("");
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const [feedback, setFeedback] = useState("");
  const [shared, setShared] = useState<SharedPoint | null>(null);
  const [pending, setPending] = useState(false);
  const active = trip.status === "in_progress";
  const employee = isOwner && role === "field_employee";
  const manager = role === "manager";
  const endpoint = `/api/orgs/${orgId}/trips/${trip.id}/lifecycle`;
  const sessions = `/api/orgs/${orgId}/location/sessions`;
  const pendingKey = `fieldtrack:pending-trip-submit:${orgId}:${trip.ownerUserId}:${trip.id}`;
  const latestNote = [...auditEvents]
    .filter(
      (event) =>
        event.eventType === "assigned_trip_action" &&
        ["update_active", "request_corrections"].includes(
          String(event.metadata.reason_code)
        )
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.note;

  useEffect(() => {
    if (!employee) return;
    if (active) setPending(localStorage.getItem(pendingKey) === "true");
    else localStorage.removeItem(pendingKey);
  }, [active, employee, pendingKey]);

  useEffect(() => {
    if (!employee || !active || !navigator.permissions) return;
    let permission: PermissionStatus | undefined;
    let disposed = false;
    function revoke() {
      if (permission?.state === "granted") return;
      void send(
        sessions,
        { tripId: trip.id, reason: "Device permission withdrawn" },
        "DELETE"
      ).catch(() => undefined);
    }
    void navigator.permissions
      .query({ name: "geolocation" })
      .then((status) => {
        if (disposed) return;
        permission = status;
        status.addEventListener("change", revoke);
        if (status.state === "denied") revoke();
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      permission?.removeEventListener("change", revoke);
    };
  }, [employee, active, sessions, trip.id]);

  useEffect(() => {
    if (!shared) return;
    const timer = window.setTimeout(() => setShared(null), 15000);
    return () => window.clearTimeout(timer);
  }, [shared]);

  async function run(action: string) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setFeedback("");
    try {
      if (action === "allow_sharing") {
        await readDevicePosition();
        await send(sessions, {
          tripId: trip.id,
          consentRecordedAt: new Date().toISOString(),
        });
        setFeedback("Sharing enabled. Select Share current location to send one point.");
      } else if (action === "stop_sharing") {
        await send(
          sessions,
          { tripId: trip.id, reason: "Employee stopped sharing" },
          "DELETE"
        );
        setFeedback("Sharing stopped.");
      } else if (action === "share_location") {
        const { coords } = await readDevicePosition();
        await send(endpoint, {
          action,
          latitude: coords.latitude,
          longitude: coords.longitude,
        });
        setFeedback("Current work location shared.");
      } else if (action === "read_shared_location") {
        setShared(null);
        const point: SharedPoint | null = await send(endpoint, { action });
        setShared(point);
        if (!point) setFeedback("No work location is currently shared.");
      } else if (action === "manual_visit") {
        const visit = await send(endpoint, { action, stopId, note });
        window.location.assign(`/visits/${visit.id}`);
      } else {
        if (action === "submit") {
          setPending(true);
          localStorage.setItem(pendingKey, "true");
        }
        const plan =
          action === "update_active" && stopId && plannedAt
            ? { stopId, plannedAt: new Date(plannedAt).toISOString() }
            : undefined;
        await send(endpoint, {
          action,
          expectedUpdatedAt: trip.updatedAt,
          note: note || undefined,
          plan,
        });
        if (action === "submit") localStorage.removeItem(pendingKey);
        window.location.reload();
      }
    } catch (error) {
      setFeedback(
        error instanceof Error ? error.message : "Unable to complete this action."
      );
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  const button = (action: string, label: string, disabled = false) => (
    <button
      type="button"
      className="btn btn-secondary"
      disabled={busy || disabled}
      onClick={() => void run(action)}
    >
      {label}
    </button>
  );
  const reviewing = manager && trip.status === "submitted_for_review";
  const correcting = employee && trip.status === "corrections_requested";
  const canCancel = manager && (active || trip.status === "assigned");
  const noteShort = note.trim().length < 3;

  return (
    <section className="card" aria-labelledby="assigned-trip-workflow">
      <h2 id="assigned-trip-workflow">Trip workflow</h2>
      {latestNote && <p className="card-meta">Latest manager note: {latestNote}</p>}
      {employee && trip.status === "assigned" && button("start", "Start trip")}
      {manager && trip.status === "assigned" && (
        <Link className="btn btn-secondary" href={`/trips/${trip.id}/edit`}>
          Edit assigned trip
        </Link>
      )}
      {(reviewing || correcting || canCancel || (active && employee)) && (
        <label>
          Note or reason
          <textarea
            value={note}
            maxLength={1000}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
      )}
      {active && (manager || employee) && (
        <label>
          {manager ? "Unstarted stop to reschedule" : "Stop for unverified visit"}
          <select value={stopId} onChange={(event) => setStopId(event.target.value)}>
            <option value="">Choose a stop</option>
            {stops
              .filter((stop) => stop.status === "planned" && !visits[stop.id])
              .map((stop) => (
                <option key={stop.id} value={stop.id}>
                  Stop {stop.sequenceNumber}
                </option>
              ))}
          </select>
        </label>
      )}
      {manager && active && (
        <>
          {stopId && (
            <label>
              New arrival time
              <input
                type="datetime-local"
                value={plannedAt}
                onChange={(event) => setPlannedAt(event.target.value)}
              />
            </label>
          )}
          {button(
            "update_active",
            "Save trip update",
            noteShort || (Boolean(stopId) && !plannedAt)
          )}
          {button("read_shared_location", "Show last shared work location")}
          {shared && (
            <p>
              {shared.latitude.toFixed(5)}, {shared.longitude.toFixed(5)} at{" "}
              {new Date(shared.sharedAt).toLocaleString()}
            </p>
          )}
        </>
      )}
      {employee && active && (
        <>
          <p className="card-meta">
            Each stop needs a completed visit and synced evidence.
          </p>
          {pending && (
            <p role="status">Submission pending. Finish syncing evidence, then retry.</p>
          )}
          {button("manual_visit", "Record unverified visit", !stopId || noteShort)}
          {button("submit", pending ? "Retry trip submission" : "Submit completed trip")}
          {button("allow_sharing", "Allow trip location sharing")}
          {button("share_location", "Share current location")}
          {button("stop_sharing", "Stop sharing")}
        </>
      )}
      {canCancel && button("cancel", "Cancel trip", noteShort)}
      {reviewing && (
        <>
          <p className="card-meta">
            Review the visit evidence. Explain how you verified any unverified visits in
            the note.
          </p>
          {button("request_corrections", "Request corrections", noteShort)}
          {button("close", "Verify evidence and close trip")}
        </>
      )}
      {correcting && (
        <>
          <p className="card-meta">
            Open a visit to add supporting evidence, then describe the correction here.
          </p>
          {button("resubmit", "Resubmit corrected trip", noteShort)}
        </>
      )}
      {trip.status === "closed" && <p>The manager closed this trip.</p>}
      {trip.status === "cancelled" && <p>The manager cancelled this trip.</p>}
      {busy && <p role="status">Working…</p>}
      {feedback && <p role="status">{feedback}</p>}
    </section>
  );
}
