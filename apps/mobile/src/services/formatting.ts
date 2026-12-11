import type { MobileTripLifecycleStatus } from "../types";

const dates = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeZone: "UTC",
});
const timestamps = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});
const statuses: Record<MobileTripLifecycleStatus, string> = {
  assigned: "Assigned",
  submitted_for_review: "Submitted for review",
  corrections_requested: "Corrections requested",
  cancelled: "Cancelled",
  closed: "Closed",
  draft: "Draft",
  submitted: "Pending review",
  approved: "Approved",
  changes_requested: "Changes requested",
  rejected: "Rejected",
  in_progress: "In progress",
  completed: "Completed",
};

export function formatTripDates(start: string, end: string) {
  const first = Date.parse(start);
  const last = Date.parse(end);
  if (!Number.isFinite(first) || !Number.isFinite(last) || first > last) {
    return "Schedule unavailable";
  }
  return first === last
    ? dates.format(first)
    : `${dates.format(first)} – ${dates.format(last)}`;
}

export function formatTimestamp(value: string | null) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? timestamps.format(time) : "—";
}

export function formatTripStatus(status: MobileTripLifecycleStatus) {
  return statuses[status];
}
