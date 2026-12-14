import "server-only";
import {
  AppError,
  type CursorPaginationMeta,
  decodeCursor,
  encodeCursor,
} from "@/lib/http/envelope";
import {
  assertManagerTeamAccess,
  assertTenantResourceOwnership,
  isUserInAuthorizedScope,
  requireOrgPermission,
  resolveTenantContext,
} from "@/modules/tenancy/authorization";
import type { AuthenticatedUser } from "@/modules/tenancy/domain";
import type { TenancyRepository } from "@/modules/tenancy/repository";
import type { TripStatus } from "@/modules/trips/domain";
import { tripIdParamSchema } from "@/modules/trips/schemas";
import { visitIdParamSchema } from "@/modules/visits/schemas";
import { buildManagerReportCsv } from "./csv";
import {
  DASHBOARD_METRIC_DEFINITIONS,
  type DashboardMetricsSummary,
  type OperationsReportSummary,
  type PlannedVsActualStopRow,
  type StoreVisitMetric,
  type TerritoryAnalyticsSummary,
  type TripPlannedVsActualDetail,
  type VisitPlannedVsActualDetail,
} from "./domain";
import type { OrgOperationalDataset, ReportingRepository } from "./repository";
export type { OperationsReportFilter };
import {
  type ManagerDashboardFilter,
  managerDashboardFilterSchema,
  type OperationsReportFilter,
  operationsReportFilterSchema,
} from "./schemas";

const LOCATION_DISCLOSURE_TEXT =
  "Location is recorded only as a point-in-time check-in/check-out snapshot, never continuous live tracking. Device coordinates and accuracy are stored as unverified device-reported data, not verified proof of identity or location truth.";

export interface ManagerDashboardResult {
  metrics: DashboardMetricsSummary;
  items: PlannedVsActualStopRow[];
  pagination: CursorPaginationMeta;
}

export interface ManagerCsvExportResult {
  csv: string;
  rowCount: number;
  fileName: string;
}

function isOverdueStop(
  row: Pick<
    PlannedVsActualStopRow,
    "tripStatus" | "tripEndDate" | "plannedStopStatus" | "actualVisitStatus"
  >,
  utcDate: string
) {
  return (
    ["assigned", "approved", "in_progress"].includes(row.tripStatus) &&
    row.plannedStopStatus === "planned" &&
    row.tripEndDate < utcDate &&
    row.actualVisitStatus !== "submitted" &&
    row.actualVisitStatus !== "reviewed"
  );
}

function buildStopRowsForTrip(params: {
  tripId: string;
  dataset: OrgOperationalDataset;
  referenceDateUtc: string;
}): PlannedVsActualStopRow[] {
  const { dataset, referenceDateUtc } = params;
  const trip = dataset.trips.find((t) => t.id === params.tripId);
  if (!trip) return [];

  const storeMap = new Map(dataset.stores.map((s) => [s.id, s]));
  const stops = dataset.tripStops
    .filter((s) => s.orgId === trip.orgId && s.tripId === trip.id)
    .sort((a, b) => a.sequenceNumber - b.sequenceNumber);

  return stops.map((stop) => {
    const store = storeMap.get(stop.storeId);
    const visit =
      dataset.visits.find((v) => v.orgId === trip.orgId && v.tripStopId === stop.id) ??
      null;

    const visitChecklist = visit
      ? dataset.checklistItems.filter(
          (c) => c.orgId === trip.orgId && c.visitId === visit.id
        )
      : [];
    const requiredItems = visitChecklist.filter((c) => c.required);
    const requiredCompleted = requiredItems.filter((c) => c.completedAt !== null).length;
    const flaggedCount = visitChecklist.filter((c) => c.flagged).length;

    const visitEvidence = visit
      ? dataset.evidence.filter((e) => e.orgId === trip.orgId && e.visitId === visit.id)
      : [];

    const actualVisitStatus = visit ? visit.status : "not_started";
    const attentionReasons: string[] = [];

    if (
      ["changes_requested", "corrections_requested", "rejected"].includes(trip.status)
    ) {
      attentionReasons.push(`Trip status is '${trip.status}'`);
    }

    if (
      isOverdueStop(
        {
          tripStatus: trip.status,
          tripEndDate: trip.endDate,
          plannedStopStatus: stop.status,
          actualVisitStatus,
        },
        referenceDateUtc
      )
    ) {
      attentionReasons.push(
        `Overdue stop: trip end_date (${trip.endDate} UTC) passed without completed checkout`
      );
    }

    if (flaggedCount > 0) {
      attentionReasons.push(`${flaggedCount} checklist item(s) flagged by employee`);
    }

    if (visit && visit.checkInLocation.status !== "captured_unverified") {
      attentionReasons.push(`Check-in location status: ${visit.checkInLocation.status}`);
    }

    if (
      visit &&
      (visit.status === "submitted" || visit.status === "reviewed") &&
      visit.checkOutLocation.status !== "captured_unverified"
    ) {
      attentionReasons.push(
        `Check-out location status: ${visit.checkOutLocation.status}`
      );
    }

    return {
      tripId: trip.id,
      tripTitle: trip.title,
      tripStatus: trip.status,
      tripStartDate: trip.startDate,
      tripEndDate: trip.endDate,
      ownerUserId: trip.ownerUserId,
      tripStopId: stop.id,
      sequenceNumber: stop.sequenceNumber,
      storeId: stop.storeId,
      storeName: store?.name ?? "Unknown Store",
      storeRegion: store?.region ?? "Unknown Region",
      plannedAt: stop.plannedAt,
      plannedStopStatus: stop.status,
      actualVisitId: visit?.id ?? null,
      actualVisitStatus,
      checkedInAt: visit?.checkedInAt ?? null,
      checkedOutAt: visit?.checkedOutAt ?? null,
      checkInLocation: visit?.checkInLocation ?? null,
      checkOutLocation: visit?.checkOutLocation ?? null,
      requiredChecklistCompletedCount: requiredCompleted,
      requiredChecklistTotalCount: requiredItems.length,
      flaggedChecklistCount: flaggedCount,
      evidenceCount: visitEvidence.length,
      visitNotes: visit?.notes ?? "",
      requiresAttention: attentionReasons.length > 0,
      attentionReasons,
    };
  });
}

function evaluateFilteredDashboardDataset(params: {
  orgId: string;
  dataset: OrgOperationalDataset;
  filter: ManagerDashboardFilter;
  referenceDateUtc: string;
}): {
  metrics: DashboardMetricsSummary;
  matchingStopRows: PlannedVsActualStopRow[];
} {
  const { orgId, dataset, filter, referenceDateUtc } = params;

  // Defense-in-depth: strictly enforce orgId boundary on every entity collection
  const orgScopedDataset: OrgOperationalDataset = {
    stores: dataset.stores.filter((s) => s.orgId === orgId),
    trips: dataset.trips.filter((t) => t.orgId === orgId),
    tripStops: dataset.tripStops.filter((s) => s.orgId === orgId),
    visits: dataset.visits.filter((v) => v.orgId === orgId),
    checklistItems: dataset.checklistItems.filter((c) => c.orgId === orgId),
    evidence: dataset.evidence.filter((e) => e.orgId === orgId),
    auditEvents: dataset.auditEvents.filter((a) => a.orgId === orgId),
  };

  // Filter trips by date range, employee, tripStatus, and storeId
  const matchingTrips = orgScopedDataset.trips.filter((trip) => {
    if (filter.startDateFrom && trip.startDate < filter.startDateFrom) {
      return false;
    }
    if (filter.startDateTo && trip.startDate > filter.startDateTo) {
      return false;
    }
    if (filter.employeeUserId && trip.ownerUserId !== filter.employeeUserId) {
      return false;
    }
    if (filter.tripStatus && trip.status !== filter.tripStatus) {
      return false;
    }
    if (filter.storeId) {
      const hasStoreStop = orgScopedDataset.tripStops.some(
        (s) => s.tripId === trip.id && s.storeId === filter.storeId
      );
      if (!hasStoreStop) {
        return false;
      }
    }
    return true;
  });

  // Build stop rows across matching trips, then apply stop-level filters (storeId, visitStatus, onlyExceptions)
  const allStopRowsForMatchingTrips = matchingTrips.flatMap((trip) =>
    buildStopRowsForTrip({
      tripId: trip.id,
      dataset: orgScopedDataset,
      referenceDateUtc,
    })
  );

  const filteredStopRows = allStopRowsForMatchingTrips.filter((row) => {
    if (filter.storeId && row.storeId !== filter.storeId) {
      return false;
    }
    if (filter.visitStatus && row.actualVisitStatus !== filter.visitStatus) {
      return false;
    }
    if (filter.onlyExceptions && !row.requiresAttention) {
      return false;
    }
    return true;
  });

  // Sort deterministically by tripStartDate desc, sequenceNumber asc, tripStopId desc
  filteredStopRows.sort((a, b) => {
    const dateCmp = b.tripStartDate.localeCompare(a.tripStartDate);
    if (dateCmp !== 0) return dateCmp;
    if (a.sequenceNumber !== b.sequenceNumber) {
      return a.sequenceNumber - b.sequenceNumber;
    }
    return b.tripStopId.localeCompare(a.tripStopId);
  });

  // Compute documented metrics
  const tripsForMetrics = filter.onlyExceptions
    ? matchingTrips.filter((trip) => {
        const stopRows = allStopRowsForMatchingTrips.filter((r) => r.tripId === trip.id);
        return (
          trip.status === "changes_requested" ||
          trip.status === "rejected" ||
          stopRows.some((r) => r.requiresAttention)
        );
      })
    : matchingTrips;

  const tripsAwaitingApproval = tripsForMetrics.filter(
    (t) => t.status === "submitted"
  ).length;

  let approvedNotStarted = 0;
  let inProgress = 0;
  let completedAllStopsCheckedOut = 0;

  for (const trip of tripsForMetrics) {
    if (
      trip.status !== "approved" &&
      trip.status !== "in_progress" &&
      trip.status !== "completed"
    ) {
      continue;
    }

    const tripStopRows = allStopRowsForMatchingTrips.filter((r) => r.tripId === trip.id);
    const allStopsCheckedOut =
      tripStopRows.length > 0 &&
      tripStopRows.every(
        (r) => r.actualVisitStatus === "submitted" || r.actualVisitStatus === "reviewed"
      );

    if (trip.status === "completed" || allStopsCheckedOut) {
      completedAllStopsCheckedOut += 1;
    } else if (
      trip.status === "in_progress" ||
      tripStopRows.some((r) => r.actualVisitStatus !== "not_started")
    ) {
      inProgress += 1;
    } else {
      approvedNotStarted += 1;
    }
  }

  const approvedTrips = approvedNotStarted + inProgress + completedAllStopsCheckedOut;

  const completedVisits = filteredStopRows.filter(
    (r) => r.actualVisitStatus === "submitted" || r.actualVisitStatus === "reviewed"
  ).length;

  const pendingVisits = filteredStopRows.filter(
    (r) =>
      (r.tripStatus === "approved" || r.tripStatus === "in_progress") &&
      (r.actualVisitStatus === "not_started" || r.actualVisitStatus === "in_progress")
  ).length;

  // Exceptions requiring attention: count of stop rows with `requiresAttention` PLUS matching trips with no stops that are in `changes_requested` or `rejected`
  const exceptionStopCount = filteredStopRows.filter((r) => r.requiresAttention).length;
  const zeroStopExceptionTrips = tripsForMetrics.filter(
    (t) =>
      (t.status === "changes_requested" || t.status === "rejected") &&
      !allStopRowsForMatchingTrips.some((r) => r.tripId === t.id)
  ).length;

  const exceptionsRequiringAttention = exceptionStopCount + zeroStopExceptionTrips;

  const tripsByStatus: Record<TripStatus, number> = {
    draft: 0,
    assigned: 0,
    submitted_for_review: 0,
    corrections_requested: 0,
    cancelled: 0,
    closed: 0,
    submitted: 0,
    approved: 0,
    in_progress: 0,
    completed: 0,
    changes_requested: 0,
    rejected: 0,
  };

  for (const trip of tripsForMetrics) {
    tripsByStatus[trip.status] = (tripsByStatus[trip.status] ?? 0) + 1;
  }

  const weekEnd = Date.parse(referenceDateUtc + "T00:00:00Z");
  const dailyCompletions = Array.from({ length: 7 }, (_, index) => ({
    date: new Date(weekEnd - (6 - index) * 86_400_000).toISOString().slice(0, 10),
    count: 0,
  }));
  const daily = new Map(dailyCompletions.map((day) => [day.date, day]));
  for (const stop of filteredStopRows) {
    if (!stop.checkedOutAt || !["submitted", "reviewed"].includes(stop.actualVisitStatus))
      continue;
    const time = Date.parse(stop.checkedOutAt);
    if (!Number.isFinite(time)) continue;
    const bucket = daily.get(new Date(time).toISOString().slice(0, 10));
    if (bucket) bucket.count++;
  }
  const exception = filteredStopRows.find((stop) => stop.requiresAttention);
  return {
    metrics: {
      dailyCompletions,
      activeTravelers: new Set(tripsForMetrics.map((trip) => trip.ownerUserId)).size,
      ...(exception && {
        exceptionPreview: {
          tripId: exception.tripId,
          storeName: exception.storeName,
          reason: exception.attentionReasons[0] ?? "Review visit progress",
        },
      }),
      tripsAwaitingApproval,
      approvedTrips,
      approvedTripsBreakdown: {
        approvedNotStarted,
        inProgress,
        completedAllStopsCheckedOut,
      },
      tripsByStatus,
      completedVisits,
      pendingVisits,
      exceptionsRequiringAttention,
      definitions: DASHBOARD_METRIC_DEFINITIONS,
      timezoneBoundaryNote:
        "All date boundaries (startDateFrom, startDateTo, trip start_date/end_date) are evaluated as ISO-8601 calendar dates in UTC (YYYY-MM-DD), and all check-in/check-out timestamps are recorded in UTC.",
      referenceDateUtc,
    },
    matchingStopRows: filteredStopRows,
  };
}

async function scopeDatasetForContext(params: {
  context: Awaited<ReturnType<typeof resolveTenantContext>>;
  dataset: OrgOperationalDataset;
  tenancyRepository: TenancyRepository;
}): Promise<OrgOperationalDataset> {
  const { context, dataset, tenancyRepository } = params;
  if (context.role !== "manager") {
    return dataset;
  }

  const scopedTrips = [];
  for (const trip of dataset.trips) {
    const inScope = await isUserInAuthorizedScope({
      context,
      targetUserId: trip.ownerUserId,
      repository: tenancyRepository,
    });
    if (inScope) {
      scopedTrips.push(trip);
    }
  }

  const scopedVisits = [];
  for (const visit of dataset.visits) {
    const inScope = await isUserInAuthorizedScope({
      context,
      targetUserId: visit.employeeUserId,
      repository: tenancyRepository,
    });
    if (inScope) {
      scopedVisits.push(visit);
    }
  }

  return {
    ...dataset,
    trips: scopedTrips,
    visits: scopedVisits,
  };
}

export async function getManagerDashboardForOrg(params: {
  user: AuthenticatedUser | null;
  candidateOrgId: unknown;
  rawQuery: unknown;
  tenancyRepository: TenancyRepository;
  reportingRepository: ReportingRepository;
  now?: Date;
}): Promise<ManagerDashboardResult> {
  const context = await resolveTenantContext({
    user: params.user,
    candidateOrgId: params.candidateOrgId,
    repository: params.tenancyRepository,
  });

  requireOrgPermission(context, "visits:review");

  const filter = managerDashboardFilterSchema.parse(params.rawQuery ?? {});
  if (
    context.role === "manager" &&
    filter.employeeUserId &&
    filter.employeeUserId !== context.user.id
  ) {
    await assertManagerTeamAccess({
      context,
      targetUserId: filter.employeeUserId,
      repository: params.tenancyRepository,
    });
  }

  const rawDataset = await params.reportingRepository.loadOrgOperationalDataset(
    context.orgId
  );
  const dataset = await scopeDatasetForContext({
    context,
    dataset: rawDataset,
    tenancyRepository: params.tenancyRepository,
  });
  const referenceDateUtc = (params.now ?? new Date()).toISOString().slice(0, 10);

  const { metrics, matchingStopRows } = evaluateFilteredDashboardDataset({
    orgId: context.orgId,
    dataset,
    filter,
    referenceDateUtc,
  });

  let rowsAfterCursor = matchingStopRows;
  if (filter.cursor) {
    const decoded = decodeCursor(filter.cursor);
    const cursorDate = decoded.createdAt.slice(0, 10);
    rowsAfterCursor = matchingStopRows.filter(
      (r) =>
        r.tripStartDate < cursorDate ||
        (r.tripStartDate === cursorDate && r.tripStopId < decoded.id)
    );
  }

  const pageSize = filter.limit;
  const hasMore = rowsAfterCursor.length > pageSize;
  const items = hasMore ? rowsAfterCursor.slice(0, pageSize) : rowsAfterCursor;
  const last = items[items.length - 1];

  return {
    metrics,
    items,
    pagination: {
      hasMore,
      limit: pageSize,
      nextCursor:
        hasMore && last
          ? encodeCursor({
              createdAt: `${last.tripStartDate}T00:00:00.000Z`,
              id: last.tripStopId,
            })
          : null,
    },
  };
}

export async function exportManagerReportCsvForOrg(params: {
  user: AuthenticatedUser | null;
  candidateOrgId: unknown;
  rawQuery: unknown;
  tenancyRepository: TenancyRepository;
  reportingRepository: ReportingRepository;
  now?: Date;
}): Promise<ManagerCsvExportResult> {
  const context = await resolveTenantContext({
    user: params.user,
    candidateOrgId: params.candidateOrgId,
    repository: params.tenancyRepository,
  });

  requireOrgPermission(context, "visits:review");

  const filter = managerDashboardFilterSchema.parse(params.rawQuery ?? {});
  if (
    context.role === "manager" &&
    filter.employeeUserId &&
    filter.employeeUserId !== context.user.id
  ) {
    await assertManagerTeamAccess({
      context,
      targetUserId: filter.employeeUserId,
      repository: params.tenancyRepository,
    });
  }

  const rawDataset = await params.reportingRepository.loadOrgOperationalDataset(
    context.orgId
  );
  const dataset = await scopeDatasetForContext({
    context,
    dataset: rawDataset,
    tenancyRepository: params.tenancyRepository,
  });
  const referenceDateUtc = (params.now ?? new Date()).toISOString().slice(0, 10);

  const { matchingStopRows } = evaluateFilteredDashboardDataset({
    orgId: context.orgId,
    dataset,
    filter,
    referenceDateUtc,
  });

  let rowsAfterCursor = matchingStopRows;
  if (filter.cursor) {
    const decoded = decodeCursor(filter.cursor);
    const cursorDate = decoded.createdAt.slice(0, 10);
    rowsAfterCursor = matchingStopRows.filter(
      (r) =>
        r.tripStartDate < cursorDate ||
        (r.tripStartDate === cursorDate && r.tripStopId < decoded.id)
    );
  }

  const exportRows = rowsAfterCursor.slice(0, filter.limit);
  const csv = buildManagerReportCsv(exportRows);

  return {
    csv,
    rowCount: exportRows.length,
    fileName: `fieldtrack-report-${context.orgId.slice(0, 8)}-${referenceDateUtc}.csv`,
  };
}

export async function getTripPlannedVsActualForOrg(params: {
  user: AuthenticatedUser | null;
  candidateOrgId: unknown;
  candidateTripId: unknown;
  tenancyRepository: TenancyRepository;
  reportingRepository: ReportingRepository;
  now?: Date;
}): Promise<TripPlannedVsActualDetail> {
  const context = await resolveTenantContext({
    user: params.user,
    candidateOrgId: params.candidateOrgId,
    repository: params.tenancyRepository,
  });

  requireOrgPermission(context, "trips:read_own");

  const { tripId } = tripIdParamSchema.parse({
    tripId: params.candidateTripId,
  });
  const dataset = await params.reportingRepository.loadOrgOperationalDataset(
    context.orgId
  );

  const trip = dataset.trips.find((t) => t.orgId === context.orgId && t.id === tripId);

  assertTenantResourceOwnership({
    context,
    resource: trip,
    requireOwnership: true,
    allowManagerOverride: true,
  });

  if (!trip) {
    throw new AppError(
      "NOT_FOUND",
      "The requested trip was not found in your active organization",
      404
    );
  }

  if (context.role === "manager" && trip.ownerUserId !== context.user.id) {
    await assertManagerTeamAccess({
      context,
      targetUserId: trip.ownerUserId,
      repository: params.tenancyRepository,
    });
  }

  const referenceDateUtc = (params.now ?? new Date()).toISOString().slice(0, 10);
  const stops = buildStopRowsForTrip({
    tripId: trip.id,
    dataset,
    referenceDateUtc,
  });

  const completedStopCount = stops.filter(
    (s) => s.actualVisitStatus === "submitted" || s.actualVisitStatus === "reviewed"
  ).length;
  const totalStopCount = stops.length;
  const isCompleteAllStopsCheckedOut =
    totalStopCount > 0 && completedStopCount === totalStopCount;

  const auditEvents = dataset.auditEvents.filter(
    (e) => e.orgId === context.orgId && e.tripId === trip.id
  );

  return {
    trip,
    isCompleteAllStopsCheckedOut,
    completedStopCount,
    totalStopCount,
    stops,
    auditEvents,
    locationDisclosure: LOCATION_DISCLOSURE_TEXT,
  };
}

export async function getVisitPlannedVsActualForOrg(params: {
  user: AuthenticatedUser | null;
  candidateOrgId: unknown;
  candidateVisitId: unknown;
  tenancyRepository: TenancyRepository;
  reportingRepository: ReportingRepository;
  now?: Date;
}): Promise<VisitPlannedVsActualDetail> {
  const context = await resolveTenantContext({
    user: params.user,
    candidateOrgId: params.candidateOrgId,
    repository: params.tenancyRepository,
  });

  requireOrgPermission(context, "visits:record_own");

  const { visitId } = visitIdParamSchema.parse({
    visitId: params.candidateVisitId,
  });
  const dataset = await params.reportingRepository.loadOrgOperationalDataset(
    context.orgId
  );

  const visit = dataset.visits.find((v) => v.orgId === context.orgId && v.id === visitId);

  assertTenantResourceOwnership({
    context,
    resource: visit
      ? {
          id: visit.id,
          orgId: visit.orgId,
          ownerUserId: visit.employeeUserId,
        }
      : null,
    requireOwnership: true,
    allowManagerOverride: true,
  });

  if (!visit) {
    throw new AppError(
      "NOT_FOUND",
      "The requested visit was not found in your active organization",
      404
    );
  }

  if (context.role === "manager" && visit.employeeUserId !== context.user.id) {
    await assertManagerTeamAccess({
      context,
      targetUserId: visit.employeeUserId,
      repository: params.tenancyRepository,
    });
  }

  const stop = dataset.tripStops.find(
    (s) => s.orgId === context.orgId && s.id === visit.tripStopId
  );
  const trip = stop
    ? dataset.trips.find((t) => t.orgId === context.orgId && t.id === stop.tripId)
    : undefined;

  if (!stop || !trip) {
    throw new AppError(
      "NOT_FOUND",
      "Parent trip or stop for this visit was not found in your active organization",
      404
    );
  }

  const store =
    dataset.stores.find((s) => s.orgId === context.orgId && s.id === stop.storeId) ??
    null;

  const checklistItems = dataset.checklistItems.filter(
    (c) => c.orgId === context.orgId && c.visitId === visit.id
  );
  const evidence = dataset.evidence.filter(
    (e) => e.orgId === context.orgId && e.visitId === visit.id
  );

  const requiredItems = checklistItems.filter((c) => c.required);
  const requiredChecklistCompletedCount = requiredItems.filter(
    (c) => c.completedAt !== null
  ).length;
  const requiredChecklistTotalCount = requiredItems.length;
  const flaggedChecklistCount = checklistItems.filter((c) => c.flagged).length;

  const attentionReasons: string[] = [];
  if (flaggedChecklistCount > 0) {
    attentionReasons.push(
      `${flaggedChecklistCount} checklist item(s) flagged by employee`
    );
  }
  if (visit.checkInLocation.status !== "captured_unverified") {
    attentionReasons.push(`Check-in location status: ${visit.checkInLocation.status}`);
  }
  if (
    (visit.status === "submitted" || visit.status === "reviewed") &&
    visit.checkOutLocation.status !== "captured_unverified"
  ) {
    attentionReasons.push(`Check-out location status: ${visit.checkOutLocation.status}`);
  }

  return {
    visit,
    trip,
    stop,
    store,
    checklistItems,
    evidence,
    requiredChecklistCompletedCount,
    requiredChecklistTotalCount,
    flaggedChecklistCount,
    requiresAttention: attentionReasons.length > 0,
    attentionReasons,
    locationDisclosure: LOCATION_DISCLOSURE_TEXT,
  };
}

export async function getOperationsReportForOrg(params: {
  user: AuthenticatedUser | null;
  candidateOrgId: unknown;
  rawQuery: unknown;
  tenancyRepository: TenancyRepository;
  reportingRepository: ReportingRepository;
  now?: Date;
}): Promise<OperationsReportSummary> {
  const context = await resolveTenantContext({
    user: params.user,
    candidateOrgId: params.candidateOrgId,
    repository: params.tenancyRepository,
  });

  requireOrgPermission(context, "visits:review");

  const filter = operationsReportFilterSchema.parse(params.rawQuery ?? {});
  const rawDataset = await params.reportingRepository.loadOrgOperationalDataset(
    context.orgId
  );
  const dataset = await scopeDatasetForContext({
    context,
    dataset: rawDataset,
    tenancyRepository: params.tenancyRepository,
  });
  const now = params.now ?? new Date();
  const referenceDateUtc = now.toISOString().slice(0, 10);

  // Determine date boundary window
  let startDateFrom: string;
  let startDateTo: string;
  let label: string;

  const range = filter.range ?? "30d";

  if (range === "7d") {
    startDateTo = referenceDateUtc;
    const fromDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    startDateFrom = fromDate.toISOString().slice(0, 10);
    label = "Last 7 Days";
  } else if (range === "30d") {
    startDateTo = referenceDateUtc;
    const fromDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    startDateFrom = fromDate.toISOString().slice(0, 10);
    label = "Trailing 30 Days";
  } else if (range === "quarter") {
    const month = now.getUTCMonth();
    const q = Math.floor(month / 3) + 1;
    const startMonth = (q - 1) * 3;
    const endMonth = startMonth + 3;
    const year = now.getUTCFullYear();
    startDateFrom = `${year}-${String(startMonth + 1).padStart(2, "0")}-01`;
    const lastDayOfQ = new Date(Date.UTC(year, endMonth, 0));
    startDateTo = lastDayOfQ.toISOString().slice(0, 10);
    label = `Q${q} ${year}`;
  } else if (range === "ytd") {
    const year = now.getUTCFullYear();
    startDateFrom = `${year}-01-01`;
    startDateTo = referenceDateUtc;
    label = `Year to Date (${year})`;
  } else {
    startDateFrom =
      filter.startDateFrom ??
      new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    startDateTo = filter.startDateTo ?? referenceDateUtc;
    label = `${startDateFrom} to ${startDateTo}`;
  }

  if (filter.startDateFrom) startDateFrom = filter.startDateFrom;
  if (filter.startDateTo) startDateTo = filter.startDateTo;

  // Tenant-scoped dataset defense-in-depth
  const orgScopedDataset: OrgOperationalDataset = {
    stores: dataset.stores.filter((s) => s.orgId === context.orgId),
    trips: dataset.trips.filter((t) => t.orgId === context.orgId),
    tripStops: dataset.tripStops.filter((s) => s.orgId === context.orgId),
    visits: dataset.visits.filter((v) => v.orgId === context.orgId),
    checklistItems: dataset.checklistItems.filter((c) => c.orgId === context.orgId),
    evidence: dataset.evidence.filter((e) => e.orgId === context.orgId),
    auditEvents: dataset.auditEvents.filter((a) => a.orgId === context.orgId),
  };

  // Filter trips by date range
  let matchingTrips = orgScopedDataset.trips.filter((trip) => {
    return trip.startDate >= startDateFrom && trip.startDate <= startDateTo;
  });

  // Build stop rows
  let stopRows = matchingTrips.flatMap((trip) =>
    buildStopRowsForTrip({
      tripId: trip.id,
      dataset: orgScopedDataset,
      referenceDateUtc,
    })
  );

  // Apply territory filter if provided
  if (filter.territory && filter.territory !== "all") {
    const term = filter.territory.toLowerCase();
    stopRows = stopRows.filter((row) => row.storeRegion.toLowerCase().includes(term));
    const visibleTripIds = new Set(stopRows.map((row) => row.tripId));
    matchingTrips = matchingTrips.filter((trip) => visibleTripIds.has(trip.id));
  }

  // Sort rows deterministically
  stopRows.sort((a, b) => {
    const dateCmp = b.tripStartDate.localeCompare(a.tripStartDate);
    if (dateCmp !== 0) return dateCmp;
    if (a.sequenceNumber !== b.sequenceNumber) {
      return a.sequenceNumber - b.sequenceNumber;
    }
    return b.tripStopId.localeCompare(a.tripStopId);
  });

  // Metric: Trips created, submitted, approved, rejected, and completed
  const totalTrips = matchingTrips.length;
  let completedTrips = 0;
  for (const trip of matchingTrips) {
    const tripRows = stopRows.filter((r) => r.tripId === trip.id);
    const allStopsCheckedOut =
      tripRows.length > 0 &&
      tripRows.every(
        (r) => r.actualVisitStatus === "submitted" || r.actualVisitStatus === "reviewed"
      );
    if (trip.status === "completed" || allStopsCheckedOut) {
      completedTrips += 1;
    }
  }

  // Metric: Planned vs completed store visits
  const scheduledVisits = stopRows.length;
  const completedVisits = stopRows.filter(
    (r) => r.actualVisitStatus === "submitted" || r.actualVisitStatus === "reviewed"
  ).length;
  const visitCompletionRate =
    scheduledVisits > 0 ? Math.round((completedVisits / scheduledVisits) * 100) : 0;

  // Metric: Audit compliance score (% completed visits with zero flagged items)
  const cleanCompletedVisits = stopRows.filter(
    (r) =>
      (r.actualVisitStatus === "submitted" || r.actualVisitStatus === "reviewed") &&
      r.flaggedChecklistCount === 0
  ).length;
  const auditComplianceScore =
    completedVisits > 0
      ? Math.round((cleanCompletedVisits / completedVisits) * 100)
      : 100;

  const completedDurations = new Map<PlannedVsActualStopRow, number>();
  const reportTime = now.getTime();
  for (const row of stopRows) {
    if (
      !["submitted", "reviewed"].includes(row.actualVisitStatus ?? "") ||
      !row.checkedInAt ||
      !row.checkedOutAt
    )
      continue;
    const checkIn = Date.parse(row.checkedInAt);
    const checkOut = Date.parse(row.checkedOutAt);
    if (Number.isFinite(checkIn) && checkOut > checkIn && checkOut <= reportTime) {
      completedDurations.set(row, checkOut - checkIn);
    }
  }
  const totalFieldHoursMs = [...completedDurations.values()].reduce(
    (total, duration) => total + duration,
    0
  );
  const totalFieldHours = Math.round((totalFieldHoursMs / 3_600_000) * 10) / 10;
  const invalidVisitDurationCount = completedVisits - completedDurations.size;

  // Metric: Missed visits and operational exceptions
  const exceptionsLogged = stopRows.filter((r) => r.requiresAttention).length;

  // Metric: Evidence completion rate (% completed visits with at least 1 evidence item)
  const visitsWithEvidence = stopRows.filter(
    (r) =>
      (r.actualVisitStatus === "submitted" || r.actualVisitStatus === "reviewed") &&
      r.evidenceCount > 0
  ).length;
  const evidenceCompletionRate =
    completedVisits > 0 ? Math.round((visitsWithEvidence / completedVisits) * 100) : 100;

  // Metric: Overdue visits (uncompleted stops where trip end date has passed)
  const overdueVisitsCount = stopRows.filter((row) =>
    isOverdueStop(row, referenceDateUtc)
  ).length;
  const pendingReviewCount = matchingTrips.filter(
    (trip) => trip.status === "submitted_for_review"
  ).length;
  const flaggedVisitsCount = stopRows.filter(
    (row) => row.flaggedChecklistCount > 0
  ).length;

  // Metric: Check-in/out compliance rate (% completed visits with both timestamps)
  const fullyTimestampedVisits = stopRows.filter(
    (r) =>
      (r.actualVisitStatus === "submitted" || r.actualVisitStatus === "reviewed") &&
      Boolean(r.checkedInAt) &&
      Boolean(r.checkedOutAt)
  ).length;
  const checkInOutComplianceRate =
    completedVisits > 0
      ? Math.round((fullyTimestampedVisits / completedVisits) * 100)
      : 100;

  // Metric: Approval turnaround time
  let totalTurnaroundHours = 0;
  let decidedTripCount = 0;
  for (const trip of matchingTrips) {
    if (trip.submittedAt && trip.decidedAt) {
      const subTime = new Date(trip.submittedAt).getTime();
      const decTime = new Date(trip.decidedAt).getTime();
      if (!Number.isNaN(subTime) && !Number.isNaN(decTime) && decTime >= subTime) {
        totalTurnaroundHours += (decTime - subTime) / (1000 * 60 * 60);
        decidedTripCount += 1;
      }
    }
  }
  const approvalTurnaroundHoursAvg =
    decidedTripCount > 0
      ? Math.round((totalTurnaroundHours / decidedTripCount) * 10) / 10
      : null;

  // Metric: Active stores count in this scope
  const uniqueStoreIds = new Set(stopRows.map((r) => r.storeId));
  const activeStoresCount =
    uniqueStoreIds.size > 0 ? uniqueStoreIds.size : orgScopedDataset.stores.length;

  // Breakdown: Trips by status
  const statusColorMap: Record<TripStatus, { label: string; color: string }> = {
    assigned: { label: "Assigned", color: "#3B82F6" },
    submitted_for_review: { label: "Submitted for review", color: "#B45309" },
    corrections_requested: { label: "Corrections requested", color: "#9D67B4" },
    cancelled: { label: "Cancelled", color: "#B91C1C" },
    closed: { label: "Closed", color: "#0F766E" },
    completed: { label: "Completed", color: "var(--success-green, #059669)" },
    in_progress: { label: "In Progress", color: "var(--brand-primary, #1b3580)" },
    approved: { label: "Approved", color: "#3B82F6" },
    submitted: { label: "Submitted", color: "#F59E0B" },
    draft: { label: "Draft", color: "#9CA3AF" },
    changes_requested: { label: "Changes Requested", color: "#D97706" },
    rejected: { label: "Rejected", color: "#EF4444" },
  };

  const tripsByStatus = (Object.keys(statusColorMap) as TripStatus[]).map((st) => {
    const count = matchingTrips.filter((t) => t.status === st).length;
    const percentage = totalTrips > 0 ? Math.round((count / totalTrips) * 100) : 0;
    return {
      status: st,
      label: statusColorMap[st].label,
      count,
      percentage,
      color: statusColorMap[st].color,
    };
  });

  // Metric: Store visit coverage by territory and period
  const storesByRegion = new Map<string, typeof orgScopedDataset.stores>();
  for (const s of orgScopedDataset.stores) {
    const list = storesByRegion.get(s.region) ?? [];
    list.push(s);
    storesByRegion.set(s.region, list);
  }

  const territorySummary = Array.from(storesByRegion.entries()).map(
    ([region, storesInRegion]) => {
      const regionStoreIds = new Set(storesInRegion.map((s) => s.id));
      const regionRows = stopRows.filter((r) => regionStoreIds.has(r.storeId));
      const regionCompleted = regionRows.filter(
        (r) => r.actualVisitStatus === "submitted" || r.actualVisitStatus === "reviewed"
      ).length;
      const visitedStoreIds = new Set(
        regionRows
          .filter(
            (r) =>
              r.actualVisitStatus === "submitted" || r.actualVisitStatus === "reviewed"
          )
          .map((r) => r.storeId)
      );
      const compliance =
        regionRows.length > 0
          ? `${Math.round((regionCompleted / regionRows.length) * 100)}%`
          : "100%";
      const coveragePercentage =
        storesInRegion.length > 0
          ? Math.round((visitedStoreIds.size / storesInRegion.length) * 100)
          : 0;

      const scheduledVisits = regionRows.length;
      const missedVisits = Math.max(0, scheduledVisits - regionCompleted);

      return {
        territory: region,
        storeCount: storesInRegion.length,
        visitedStores: visitedStoreIds.size,
        scheduledVisits,
        completedVisits: regionCompleted,
        compliance,
        coveragePercentage,
        missedVisits,
      };
    }
  );

  // The report window selects trips by start date. Keep each stop in that trip's UTC week.
  const weeklyCounts = new Map<string, { planned: number; completed: number }>();
  for (const row of stopRows) {
    const monday = new Date(row.tripStartDate + "T00:00:00Z");
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const week = monday.toISOString().slice(0, 10);
    const counts = weeklyCounts.get(week) ?? { planned: 0, completed: 0 };
    counts.planned += 1;
    if (row.actualVisitStatus === "submitted" || row.actualVisitStatus === "reviewed") {
      counts.completed += 1;
    }
    weeklyCounts.set(week, counts);
  }
  const weeklyVisitsTrend = Array.from(weeklyCounts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, counts]) => ({
      week,
      visits: counts.completed,
      target: counts.planned,
      compliance: Math.round((100 * counts.completed) / counts.planned),
    }));

  // Metric: Employee activity and visit completion rates
  const ownerUserIds = Array.from(new Set(matchingTrips.map((t) => t.ownerUserId)));
  const profiles = params.tenancyRepository.getProfilesByUserIds
    ? await params.tenancyRepository.getProfilesByUserIds(ownerUserIds)
    : {};

  const repPerformance = ownerUserIds.map((userId) => {
    const userTrips = matchingTrips.filter((t) => t.ownerUserId === userId);
    const userRows = stopRows.filter((r) => r.ownerUserId === userId);
    const userCompleted = userRows.filter(
      (r) => r.actualVisitStatus === "submitted" || r.actualVisitStatus === "reviewed"
    ).length;
    const userExceptions = userRows.filter((r) => r.requiresAttention).length;

    const userDurations = userRows.flatMap((row) => {
      const duration = completedDurations.get(row);
      return duration === undefined ? [] : [duration];
    });
    const avgVisitDurationMin = userDurations.length
      ? Math.round(
          userDurations.reduce((total, duration) => total + duration, 0) /
            userDurations.length /
            60_000
        )
      : null;

    const territoryCounts = new Map<string, number>();
    for (const r of userRows) {
      territoryCounts.set(r.storeRegion, (territoryCounts.get(r.storeRegion) ?? 0) + 1);
    }
    let topTerritory = "Regional";
    let maxCount = 0;
    for (const [t, c] of territoryCounts.entries()) {
      if (c > maxCount) {
        maxCount = c;
        topTerritory = t;
      }
    }

    const outstandingAssignments = Math.max(0, userRows.length - userCompleted);
    const overdueStops = userRows.filter((row) =>
      isOverdueStop(row, referenceDateUtc)
    ).length;

    const profile = profiles[userId];
    return {
      userId,
      name:
        profile?.fullName || profile?.email || `Representative (${userId.slice(0, 8)})`,
      role: "Field Representative",
      territory: topTerritory,
      assignedTrips: userTrips.length,
      plannedStops: userRows.length,
      completedVisits: userCompleted,
      completionRate:
        userRows.length > 0 ? Math.round((userCompleted / userRows.length) * 100) : 0,
      avgVisitDurationMin,
      exceptionsFlagged: userExceptions,
      outstandingAssignments,
      overdueStops,
    };
  });

  // Metric: Store visit frequency and missed visits
  const storeVisitAnalytics: StoreVisitMetric[] = orgScopedDataset.stores.map((store) => {
    const storeRows = stopRows.filter((r) => r.storeId === store.id);
    const completed = storeRows.filter(
      (r) => r.actualVisitStatus === "submitted" || r.actualVisitStatus === "reviewed"
    ).length;
    const planned = storeRows.length;
    const missed = Math.max(0, planned - completed);
    const rate = planned > 0 ? Math.round((completed / planned) * 100) : 0;

    let lastVisitedAt: string | null = null;
    for (const r of storeRows) {
      const ts = r.checkedOutAt ?? r.checkedInAt;
      if (ts) {
        if (!lastVisitedAt || ts > lastVisitedAt) {
          lastVisitedAt = ts;
        }
      }
    }

    return {
      storeId: store.id,
      storeName: store.name,
      storeRegion: store.region,
      plannedVisitsCount: planned,
      completedVisitsCount: completed,
      missedVisitsCount: missed,
      completionRate: rate,
      lastVisitedAt,
    };
  });

  const visitIds = new Set(
    stopRows.flatMap((row) => (row.actualVisitId ? [row.actualVisitId] : []))
  );
  const outcomeRows = await params.reportingRepository.loadReportOutcomes?.(
    context.orgId,
    [...visitIds]
  );
  const followUps = outcomeRows?.followUps.filter(
    (row) =>
      visitIds.has(row.visit_id) &&
      row.created_at.slice(0, 10) >= startDateFrom &&
      row.created_at.slice(0, 10) <= startDateTo
  );
  const approvedSpend = new Map<string, number>();
  for (const expense of outcomeRows?.expenses ?? []) {
    if (visitIds.has(expense.visit_id)) {
      approvedSpend.set(
        expense.currency,
        (approvedSpend.get(expense.currency) ?? 0) + expense.amount_minor
      );
    }
  }
  let latestActivityTime = -Infinity;
  for (const row of stopRows) {
    for (const timestamp of [row.checkedInAt, row.checkedOutAt]) {
      const value = Date.parse(timestamp ?? "");
      if (value <= reportTime && value > latestActivityTime) latestActivityTime = value;
    }
  }
  const outcomes = {
    plannedStops: scheduledVisits,
    completedVisits,
    requiredAnswers: stopRows.reduce(
      (counts, row) => ({
        completed: counts.completed + row.requiredChecklistCompletedCount,
        total: counts.total + row.requiredChecklistTotalCount,
      }),
      { completed: 0, total: 0 }
    ),
    evidence: { completed: visitsWithEvidence, total: completedVisits },
    followUps: followUps
      ? {
          completed: followUps.filter((row) => row.resolved_at !== null).length,
          total: followUps.length,
        }
      : null,
    approvedSpend: outcomeRows
      ? [...approvedSpend.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([currency, amountMinor]) => ({ currency, amountMinor }))
      : null,
    latestVisitActivity: Number.isFinite(latestActivityTime)
      ? new Date(latestActivityTime).toISOString()
      : null,
    pendingReviewTrips: matchingTrips
      .filter((trip) => trip.status === "submitted_for_review")
      .map((trip) => ({ id: trip.id, title: trip.title })),
  };

  const definitions: Record<string, string> = {
    visitCompletionRate:
      "Percentage of planned store visit stops with verified check-out (completed visits / planned stops * 100).",
    auditComplianceScore:
      "Percentage of completed store visits with zero flagged audit checklist items.",
    totalFieldHours:
      "Elapsed time between valid server check-in and checkout timestamps on completed visits. Missing, malformed, reversed, zero-length and future intervals are excluded.",
    approvalTurnaroundHoursAvg:
      "Average turnaround time in hours from trip submission (submitted_at) to manager approval or rejection (decided_at).",
    exceptionsLogged:
      "Count of store visits or trips with at least one operational anomaly: checklist item flagged, overdue trip deadline, or unverified location status.",
    coveragePercentage:
      "Percentage of total active doors in a territory that have received at least one completed store visit during the period.",
    evidenceCompletionRate:
      "Percentage of completed store visits with at least one visual or signature evidence item uploaded.",
    overdueVisitsCount:
      "Unfinished planned stops on assigned, approved, or in-progress trips whose end date passed in UTC.",
    pendingReviewCount: "Trips currently submitted for completed-work review.",
    flaggedVisitsCount: "Visits with at least one flagged checklist item.",
    checkInOutComplianceRate:
      "Percentage of completed visits with both check-in and check-out server timestamps.",
  };

  return {
    timeWindow: {
      range,
      startDateFrom,
      startDateTo,
      label,
    },
    kpis: {
      visitCompletionRate,
      auditComplianceScore,
      totalFieldHours,
      invalidVisitDurationCount,
      exceptionsLogged,
      approvalTurnaroundHoursAvg,
      totalTrips,
      completedTrips,
      activeStoresCount,
      evidenceCompletionRate,
      overdueVisitsCount,
      pendingReviewCount,
      flaggedVisitsCount,
      checkInOutComplianceRate,
    },
    outcomes,
    tripsByStatus,
    weeklyVisitsTrend,
    territorySummary,
    repPerformance,
    storeVisitAnalytics,
    definitions,
    rows: stopRows,
  };
}

export async function getTerritoryAnalyticsForOrg(params: {
  user: AuthenticatedUser | null;
  candidateOrgId: unknown;
  rawQuery: unknown;
  tenancyRepository: TenancyRepository;
  reportingRepository: ReportingRepository;
  now?: Date;
}): Promise<TerritoryAnalyticsSummary> {
  const report = await getOperationsReportForOrg(params);

  const territoryMetrics = report.territorySummary.map((t) => {
    const regionReps = report.repPerformance.filter(
      (r) => r.territory.toLowerCase() === t.territory.toLowerCase()
    );
    return {
      territory: t.territory,
      storeCount: t.storeCount,
      visitedStores: t.visitedStores,
      plannedVisits: t.scheduledVisits,
      completedVisits: t.completedVisits,
      missedVisits: t.missedVisits ?? Math.max(0, t.scheduledVisits - t.completedVisits),
      visitCompletionRate:
        t.scheduledVisits > 0
          ? Math.round((t.completedVisits / t.scheduledVisits) * 100)
          : 0,
      coveragePercentage: t.coveragePercentage,
      evidenceCompletionRate: report.kpis.evidenceCompletionRate ?? 100,
      checkInOutComplianceRate: report.kpis.checkInOutComplianceRate ?? 100,
      activeRepsCount: regionReps.length,
    };
  });

  const repWorkloads = report.repPerformance.map((r) => ({
    userId: r.userId,
    name: r.name,
    territory: r.territory,
    assignedTrips: r.assignedTrips,
    plannedStops: r.plannedStops,
    completedVisits: r.completedVisits,
    completionRate: r.completionRate,
    outstandingAssignments: r.outstandingAssignments ?? 0,
    overdueStops: r.overdueStops ?? 0,
  }));

  return {
    timeWindow: report.timeWindow,
    territoryMetrics,
    repWorkloads,
    storeFrequencies: report.storeVisitAnalytics ?? [],
  };
}
