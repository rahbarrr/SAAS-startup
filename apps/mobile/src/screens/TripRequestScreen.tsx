import * as Location from "expo-location";
import {
  discardFailedVisitOperation,
  listVisitOperations,
  outboxScope,
  queueVisitOperation,
  subscribeToVisitOutbox,
  syncVisitOperations,
  tripSubmissionOperationId,
  type VisitOutboxRow,
} from "../services/visitOutbox";
import { LiveTrackingManager } from "../services/liveTracking";
import type { MobileTripSummary } from "../types";
import { NativeIcon } from "../components/NativeIcon";
import { ActionRow } from "../components/ActionRow";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { formatTimestamp, formatTripDates } from "../services/formatting";
import { DateAction, RouteEditor, StopEditor } from "../components/TripSchedule";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  BackHandler,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { VisitAction } from "../components/VisitAction";
import {
  MobileRequestError,
  type FieldTrackMobileApiClient,
  type RawTripDetailResponse,
} from "../services/api";
import {
  clearTripFormDraft,
  loadTripFormDraft,
  saveTripFormDraft,
} from "../services/visitDrafts";
import type { DirectoryScope } from "../services/storeDirectoryCache";
import { clearSavedTripReview, loadTripReview } from "../services/tripReviewCache";
import {
  buildItinerary,
  localDate,
  plannedStops,
  routeFields,
  validateTripFields,
  type Schedule,
} from "../services/tripForm";
import { createThemedStyles } from "../theme";

const decisions = {
  approved: { action: "Approve trip", confirm: "Approve" },
  changes_requested: { action: "Return for changes", confirm: "Request changes" },
  rejected: { action: "Reject trip", confirm: "Reject" },
} as const;
type Decision = keyof typeof decisions;

type Store = Awaited<
  ReturnType<FieldTrackMobileApiClient["listStoresPage"]>
>["items"][number];

export function TripRequestScreen({
  cacheScope,
  client,
  onClose,
  tripId,
  userId,
  canReview,
  manager = false,
  onExecute,
}: {
  cacheScope: DirectoryScope | null;
  client: FieldTrackMobileApiClient;
  onClose: () => void;
  tripId?: string;
  userId: string;
  canReview: boolean;
  manager?: boolean;
  onExecute?: (trip: MobileTripSummary) => void;
}) {
  const { styles, theme } = useStyles();
  const saving = useRef(false);
  const draftScope = JSON.stringify([client.getBaseUrl(), client.getOrgId(), userId]);
  const [draftMessage, setDraftMessage] = useState<string | null>(null);
  const [showFieldErrors, setShowFieldErrors] = useState(false);
  const [fields, setFields] = useState({
    title: "",
    purpose: "",
    startDate: "",
    endDate: "",
  });
  const [pickingStops, setPickingStops] = useState(false);
  const [stores, setStores] = useState<Store[]>([]);
  const [route, setRoute] = useState(() => routeFields());
  const [schedule, setSchedule] = useState<Schedule>({});

  const [storeSearch, setStoreSearch] = useState("");
  const [search, setSearch] = useState("");
  const [storeCursor, setStoreCursor] = useState<string | null>(null);
  const [storeRequest, setStoreRequest] = useState<{ cursor?: string }>({});
  const [loadingStores, setLoadingStores] = useState(true);
  const [storeError, setStoreError] = useState<string | null>(null);
  const [stops, setStops] = useState<string[]>([]);
  const [detail, setDetail] = useState<RawTripDetailResponse | null>(null);
  const [editing, setEditing] = useState(false);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [showAudit, setShowAudit] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [savedReview, setSavedReview] = useState(false);
  const backDisabled = busy && (Boolean(detail) || !tripId);
  const goBack = useCallback(() => {
    if (!saving.current && !backDisabled) onClose();
  }, [backDisabled, onClose]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      goBack();
      return true;
    });
    return () => subscription.remove();
  }, [goBack]);

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    setError(null);
    setBusy(true);
    async function load() {
      try {
        if (tripId) {
          const result = await loadTripReview(client, cacheScope, tripId, signal);
          if (signal.aborted) return;
          setDetail(result.detail);
          setSavedReview(result.saved);
        } else {
          const draft = await loadTripFormDraft(draftScope);
          if (!signal.aborted && draft) {
            setFields(draft.fields);
            setStops(draft.stops);
            setRoute(draft.route ?? routeFields());
            setSchedule(draft.schedule ?? {});
            setDraftMessage("Restored the trip draft saved on this device.");
          }
        }
      } catch (cause) {
        if (!signal.aborted) {
          setDetail(null);
          setSavedReview(false);
          setError(cause instanceof Error ? cause.message : "Could not load trip.");
        }
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    }
    void load();
    return () => request.abort();
  }, [cacheScope, client, detailAttempt, draftScope, tripId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const term = storeSearch.trim();
      if (term !== search) {
        setSearch(term);
        setStores([]);
        setStoreCursor(null);
        setStoreRequest({});
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [search, storeSearch]);

  useEffect(() => {
    if (!pickingStops || (tripId && !editing)) return;
    if (storeSearch.trim() !== search) return;
    const request = new AbortController();
    setLoadingStores(true);
    setStoreError(null);
    void client
      .listStoresPage(storeRequest.cursor, 30, search, request.signal)
      .then((page) => {
        if (request.signal.aborted) return;
        setStores((previous) => {
          if (!storeRequest.cursor) return page.items;
          const byId = new Map(previous.map((store) => [store.id, store]));
          for (const store of page.items) byId.set(store.id, store);
          return [...byId.values()];
        });

        setStoreCursor(page.nextCursor);
      })
      .catch((cause) => {
        if (!request.signal.aborted)
          setStoreError(
            cause instanceof Error ? cause.message : "Could not load stores."
          );
      })
      .finally(() => {
        if (!request.signal.aborted) setLoadingStores(false);
      });
    return () => request.abort();
  }, [client, editing, pickingStops, search, storeRequest, storeSearch, tripId]);

  async function run(
    action: () => Promise<unknown>,
    close = true,
    invalidateCache = true
  ) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
      if (invalidateCache && tripId && cacheScope)
        await clearSavedTripReview(cacheScope, tripId).catch(() => {});
      if (close) onClose();
    } catch (cause) {
      if (
        tripId &&
        cause instanceof MobileRequestError &&
        [401, 403, 404].includes(cause.status)
      ) {
        if (cacheScope) await clearSavedTripReview(cacheScope, tripId).catch(() => {});
        setDetail(null);
        setEditing(false);
        setDecision(null);
        setNote("");
      }
      setError(cause instanceof Error ? cause.message : "Trip update failed.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const [employeeId, setEmployeeId] = useState("");
  const [employees, setEmployees] = useState<
    Array<{ userId: string; fullName?: string | null }>
  >([]);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [teamLoading, setTeamLoading] = useState(manager && !tripId);
  const [teamAttempt, setTeamAttempt] = useState(0);
  const [sharedPoint, setSharedPoint] = useState<string | null>(null);
  useEffect(() => {
    if (!manager || tripId) return;
    const controller = new AbortController();
    setTeamError(null);
    setTeamLoading(true);
    async function load() {
      const members = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTeamPage(cursor, controller.signal, {
          role: "field_employee",
          status: "active",
        });
        members.push(...page.items.filter((item) => item.managerUserId === userId));
        cursor = page.nextCursor ?? undefined;
      } while (cursor && !controller.signal.aborted);
      if (!controller.signal.aborted) setEmployees(members);
    }
    void load()
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setTeamError(
            error instanceof Error ? error.message : "Could not load the team."
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setTeamLoading(false);
      });
    return () => controller.abort();
  }, [client, manager, tripId, userId, teamAttempt]);
  useEffect(() => {
    if (!sharedPoint) return;
    const timer = setTimeout(() => setSharedPoint(null), 15000);
    return () => clearTimeout(timer);
  }, [sharedPoint]);

  const fieldErrors = validateTripFields(fields);
  const trip = detail?.trip;
  const managed = Boolean(trip?.managerAssigned || trip?.status === "assigned");
  const assignedEdit = Boolean(manager && trip?.status === "assigned");
  useEffect(() => {
    if (!managed || !trip || trip.status !== "in_progress" || trip.ownerUserId !== userId)
      return;
    const activeTripId = trip.id;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void Location.getForegroundPermissionsAsync()
        .then(async (permission) => {
          if (permission.granted) return;
          await LiveTrackingManager.stopTracking(client, "Device permission withdrawn");
          await client.stopTrackingSession({
            tripId: activeTripId,
            reason: "Device permission withdrawn",
          });
        })
        .catch(() => undefined);
    });
    return () => subscription.remove();
  }, [client, managed, trip, userId]);
  const canEdit =
    assignedEdit ||
    (trip?.ownerUserId === userId &&
      (trip.status === "draft" || trip.status === "changes_requested"));
  const reviewing =
    canReview && trip?.ownerUserId !== userId && trip?.status === "submitted";
  const plannerPath = trip ? "/trips/" + encodeURIComponent(trip.id) : "/trips/new";

  function openPlanner() {
    void Linking.openURL(new URL(plannerPath, client.getBaseUrl()).toString()).catch(() =>
      setError("Could not open the trip planner in your browser.")
    );
  }

  const [queuedSubmission, setQueuedSubmission] = useState<VisitOutboxRow | null>(null);
  const submissionTripId = managed && trip?.ownerUserId === userId ? trip.id : null;
  useEffect(() => {
    if (!submissionTripId) return;
    const scope = outboxScope(client, userId);
    const id = tripSubmissionOperationId(submissionTripId);
    let disposed = false;
    const controller = new AbortController();
    const refreshQueue = async () => {
      const rows = await listVisitOperations(scope);
      if (!disposed) setQueuedSubmission(rows.find((row) => row.id === id) ?? null);
    };
    void refreshQueue().catch(() => undefined);
    const unsubscribe = subscribeToVisitOutbox(
      (completedTripId, completedOperationId) => {
        void refreshQueue().catch(() => undefined);
        if (completedTripId === submissionTripId && completedOperationId === id) {
          void loadTripReview(client, cacheScope, submissionTripId, controller.signal)
            .then((next) => {
              if (!disposed) {
                setDetail(next.detail);
                setSavedReview(next.saved);
              }
            })
            .catch(() => undefined);
        }
      }
    );
    return () => {
      disposed = true;
      controller.abort();
      unsubscribe();
    };
  }, [cacheScope, client, submissionTripId, userId]);

  async function queueSubmission() {
    if (!trip?.updatedAt)
      throw new Error("Refresh this trip while online before submitting it.");
    const scope = outboxScope(client, userId);
    const operationId = tripSubmissionOperationId(trip.id);
    const current = queuedSubmission?.failure
      ? (await client.getTripReview(trip.id)).trip
      : trip;
    if (current.status !== "in_progress" || !current.updatedAt) {
      throw new Error("This trip is no longer available for submission.");
    }
    if (queuedSubmission?.failure) await discardFailedVisitOperation(scope, operationId);
    await queueVisitOperation(scope, operationId, trip.id, {
      kind: "submit-trip",
      expectedUpdatedAt: current.updatedAt,
    });
    await syncVisitOperations(scope, client);
  }

  async function changeLifecycle(action: string) {
    if (!trip?.updatedAt)
      throw new Error("Refresh this trip while online before changing it.");
    await client.runAssignedTripAction(trip.id, {
      action,
      expectedUpdatedAt: trip.updatedAt,
      note: note.trim() || undefined,
    });
    setDetail(await client.getTripReview(trip.id));
    setNote("");
  }

  function editTrip(current: RawTripDetailResponse) {
    const { title, purpose, startDate, endDate } = current.trip;
    setFields({ title, purpose, startDate, endDate });
    setStops(
      [...current.stops]
        .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
        .map((stop) => stop.storeId)
    );
    setRoute(routeFields(current.trip));
    setSchedule(plannedStops(current));
    setEditing(true);
  }
  useEffect(() => {
    if (!pickingStops) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setPickingStops(false);
      return true;
    });
    return () => back.remove();
  }, [pickingStops]);

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <FlatList
        contentContainerStyle={styles.page}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={6}
        maxToRenderPerBatch={8}
        windowSize={7}
        data={
          pickingStops && storeSearch.trim() === search
            ? stores.filter((store) => !stops.includes(store.id))
            : []
        }
        keyExtractor={(store) => store.id}
        renderItem={({ item: store }) => (
          <ActionRow
            icon="store"
            title={store.name}
            detail={store.city || "Tap to add"}
            label={`Add ${store.name}${store.city ? ` · ${store.city}` : ""}`}
            disabled={busy || stops.length >= 50}
            onPress={() => {
              setSchedule((current) => ({
                ...current,
                [store.id]: { name: store.name, city: store.city },
              }));
              if (!route.destinationCity.trim() && store.city)
                setRoute((current) => ({ ...current, destinationCity: store.city }));
              setStops((current) =>
                current.includes(store.id) || current.length >= 50
                  ? current
                  : [...current, store.id]
              );
            }}
          />
        )}
        ListHeaderComponent={
          pickingStops ? (
            <View style={styles.group}>
              <WorkspaceHeader
                title="Select stops"
                context={stops.length + " selected"}
                onBack={() => setPickingStops(false)}
                backLabel="Back to trip form"
              />
              <TextInput
                accessibilityLabel="Search stores"
                placeholder="Store name, city or region"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.input}
                value={storeSearch}
                onChangeText={setStoreSearch}
                maxLength={120}
                autoCorrect={false}
                returnKeyType="search"
              />
              {stops.map((id, index) => {
                const name =
                  schedule[id]?.name ?? stores.find((store) => store.id === id)?.name;
                return (
                  <VisitAction
                    key={id}
                    title={`Remove stop ${index + 1}${name ? ` · ${name}` : ""}`}
                    disabled={busy}
                    onPress={() => {
                      setStops((current) => current.filter((stop) => stop !== id));
                      setSchedule((current) => {
                        const remaining = { ...current };
                        Reflect.deleteProperty(remaining, id);
                        return remaining;
                      });
                    }}
                  />
                );
              })}
              {storeSearch.trim() === search &&
                !loadingStores &&
                !storeError &&
                stores.length === 0 && (
                  <Text style={styles.label}>
                    {search ? "No matching stores." : "No stores available."}
                  </Text>
                )}
            </View>
          ) : (
            <View style={styles.group}>
              <WorkspaceHeader
                title={
                  trip?.title ??
                  (tripId ? "Trip details" : manager ? "Assign trip" : "New trip request")
                }
                onBack={backDisabled ? undefined : goBack}
                backLabel={reviewing ? "Back to approvals" : "Back to trips"}
              />
              {error && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {error}
                </Text>
              )}
              {savedReview && (
                <Text accessibilityLiveRegion="polite" style={styles.meta}>
                  Showing the last saved trip. Reconnect to make changes.
                </Text>
              )}
              {tripId && (savedReview || (error && !detail)) && (
                <VisitAction
                  title="Retry loading trip"
                  disabled={busy}
                  onPress={() => setDetailAttempt((value) => value + 1)}
                />
              )}
              {busy && tripId && !detail ? (
                <View
                  accessible
                  accessibilityLabel="Loading trip"
                  style={styles.tripSummary}
                >
                  <View style={styles.skeletonStatus} />
                  <View style={styles.skeletonDetails} />
                  {[1, 2].map((index) => (
                    <View key={index} style={styles.stopRow}>
                      <View style={styles.stopIcon} />
                      <View style={styles.skeletonStop} />
                    </View>
                  ))}
                </View>
              ) : busy ? (
                <Text accessibilityLiveRegion="polite" style={styles.meta}>
                  Working…
                </Text>
              ) : null}
              {trip && detail && !editing ? (
                <>
                  <View style={styles.tripSummary}>
                    <View style={styles.inline}>
                      <NativeIcon name="history" color={theme.colors.primary} size={16} />
                      <Text style={styles.status}>
                        {trip.status === "submitted"
                          ? "Pending review"
                          : trip.status.replaceAll("_", " ")}
                      </Text>
                    </View>
                    <Text style={styles.meta}>
                      {[formatTripDates(trip.startDate, trip.endDate), trip.travelMode]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    {!!(trip.startLocation || trip.destinationCity) && (
                      <Text style={styles.bodyStrong}>
                        {[trip.startLocation, trip.destinationCity]
                          .filter(Boolean)
                          .join(" → ")}
                      </Text>
                    )}
                    <Text style={styles.body}>{trip.purpose}</Text>
                    {trip.decisionNote ? (
                      <Text style={styles.body}>{trip.decisionNote}</Text>
                    ) : null}
                  </View>
                  {detail.progress && (trip.status === "in_progress" || trip.status === "completed") && (
                    <View style={styles.group}>
                      <Text accessibilityRole="header" style={styles.sectionTitle}>
                        Visit progress
                      </Text>
                      <Text style={styles.bodyStrong}>
                        {detail.progress.completed} completed · {detail.progress.remaining} remaining · {detail.progress.skipped} skipped
                      </Text>
                      {!!detail.progress.asOf && (
                        <Text style={styles.meta}>Updated {formatTimestamp(detail.progress.asOf)}</Text>
                      )}
                      {detail.journeyMilestones?.map((point) => (
                        <View key={point.id}>
                          <Text style={styles.bodyStrong}>
                            {point.kind === "departure" ? "Departure" : "Arrival"} · {point.placeLabel}
                          </Text>
                          <Text style={styles.meta}>
                            {formatTimestamp(point.occurredAt)} · {point.source === "self_reported" ? "Self-reported" : "Verified"}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                  <View>
                    <Text accessibilityRole="header" style={styles.sectionTitle}>
                      {reviewing ? "Requested stops" : "Itinerary"}
                    </Text>
                    {detail.stops.map((stop) => {
                      const progress = trip.status === "in_progress" || trip.status === "completed"
                        ? detail.progress?.rows.find((row) => row.id === stop.id)
                        : undefined;
                      const store = detail.executionStores?.find(
                        (item) => item.id === stop.storeId
                      );
                      const location = [store?.addressLine1, store?.city]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <View key={stop.id} style={styles.stopRow}>
                          <View style={styles.stopIcon}>
                            <NativeIcon
                              name="store"
                              color={theme.colors.primary}
                              size={18}
                            />
                          </View>
                          <View style={styles.stopInfo}>
                            <Text style={styles.bodyStrong}>
                              {store?.name ??
                                schedule[stop.storeId]?.name ??
                                `Stop ${stop.sequenceNumber}`}
                            </Text>
                            <Text style={styles.meta}>
                              {[location, reviewing ? null : progress?.state ?? stop.status]
                                .filter(Boolean)
                                .join(" · ") || "Location unavailable"}
                            </Text>
                            {progress && (
                              <Text style={styles.meta}>
                                {[progress.schedule, progress.elapsedMinutes != null && progress.elapsedMinutes + " min"]
                                  .filter(Boolean).join(" · ")}
                              </Text>
                            )}
                            {!!progress?.checkedInAt && (
                              <Text style={styles.body}>Checked in {formatTimestamp(progress.checkedInAt)}</Text>
                            )}
                            {!!progress?.checkedOutAt && (
                              <Text style={styles.body}>Checked out {formatTimestamp(progress.checkedOutAt)}</Text>
                            )}
                            {!!(stop.plannedAt || stop.serviceMinutes) && (
                              <Text style={styles.meta}>
                                {[
                                  stop.plannedAt && formatTimestamp(stop.plannedAt),
                                  stop.serviceMinutes && stop.serviceMinutes + " min",
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </Text>
                            )}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                  {managed &&
                    (!savedReview ||
                      (trip.ownerUserId === userId && trip.status === "in_progress")) && (
                      <View style={styles.tripSummary}>
                        {trip.ownerUserId === userId && trip.status === "assigned" && (
                          <VisitAction
                            title="Start trip"
                            primary
                            disabled={busy}
                            onPress={() =>
                              void run(() => changeLifecycle("start"), false)
                            }
                          />
                        )}
                        {trip.ownerUserId === userId && trip.status === "in_progress" && (
                          <>
                            <Text style={styles.meta}>
                              Complete every stop and sync its evidence before submitting.
                              If submission is blocked, retry after syncing.
                            </Text>
                            <TextInput
                              style={styles.input}
                              accessibilityLabel="Unverified visit reason"
                              placeholder="Reason for an unverified visit"
                              placeholderTextColor={theme.colors.textMuted}
                              value={note}
                              onChangeText={setNote}
                              maxLength={1000}
                            />
                            {detail.stops
                              .filter((stop) => stop.status === "planned")
                              .map((stop) => (
                                <VisitAction
                                  key={stop.id}
                                  title={`Record stop ${stop.sequenceNumber} as unverified`}
                                  disabled={busy || savedReview || note.trim().length < 3}
                                  onPress={() =>
                                    void run(async () => {
                                      await client.runAssignedTripAction(trip.id, {
                                        action: "manual_visit",
                                        stopId: stop.id,
                                        note,
                                      });
                                      onExecute?.(trip);
                                    }, false)
                                  }
                                />
                              ))}
                            <VisitAction
                              title="Open visits"
                              primary
                              disabled={busy || !onExecute}
                              onPress={() => onExecute?.(trip)}
                            />
                            {queuedSubmission && (
                              <Text accessibilityLiveRegion="polite" style={styles.meta}>
                                {queuedSubmission.failure ??
                                  "Submission pending. Visits and evidence will sync first."}
                              </Text>
                            )}
                            <VisitAction
                              title={
                                queuedSubmission?.failure
                                  ? "Retry trip submission"
                                  : "Submit completed trip"
                              }
                              disabled={
                                busy ||
                                Boolean(queuedSubmission && !queuedSubmission.failure)
                              }
                              onPress={() => void run(queueSubmission, false, false)}
                            />
                            <VisitAction
                              title="Share current work location"
                              disabled={busy || savedReview}
                              onPress={() =>
                                void run(async () => {
                                  const permission =
                                    await Location.requestForegroundPermissionsAsync();
                                  if (!permission.granted)
                                    throw new Error(
                                      "Allow device location before sharing a work point."
                                    );
                                  const { coords } =
                                    await Location.getCurrentPositionAsync({});
                                  await client.startTrackingSession({ tripId: trip.id });
                                  await client.runAssignedTripAction(trip.id, {
                                    action: "share_location",
                                    latitude: coords.latitude,
                                    longitude: coords.longitude,
                                  });
                                  setSharedPoint("Current work location shared.");
                                }, false)
                              }
                            />
                            <VisitAction
                              title="Stop location sharing"
                              disabled={busy || savedReview}
                              onPress={() =>
                                void run(async () => {
                                  await client.stopTrackingSession({
                                    tripId: trip.id,
                                    reason: "Employee stopped sharing",
                                  });
                                  await LiveTrackingManager.stopTracking(client);
                                  setSharedPoint(null);
                                }, false)
                              }
                            />
                          </>
                        )}
                        {manager && trip.status === "in_progress" && (
                          <VisitAction
                            title="Show last shared work location"
                            disabled={busy}
                            onPress={() =>
                              void run(async () => {
                                const point = await client.runAssignedTripAction<{
                                  latitude: number;
                                  longitude: number;
                                  sharedAt: string;
                                } | null>(trip.id, { action: "read_shared_location" });
                                setSharedPoint(
                                  point
                                    ? `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)} at ${new Date(point.sharedAt).toLocaleString()}`
                                    : "No work location is currently shared."
                                );
                              }, false)
                            }
                          />
                        )}
                        {sharedPoint && <Text style={styles.meta}>{sharedPoint}</Text>}
                        <VisitAction
                          title="Open follow-ups and expenses in browser"
                          disabled={busy}
                          onPress={openPlanner}
                        />
                        {((manager &&
                          ["assigned", "in_progress", "submitted_for_review"].includes(
                            trip.status
                          )) ||
                          (trip.ownerUserId === userId &&
                            trip.status === "corrections_requested")) && (
                          <TextInput
                            style={styles.input}
                            accessibilityLabel="Workflow note"
                            placeholder="Note or reason"
                            placeholderTextColor={theme.colors.textMuted}
                            value={note}
                            onChangeText={setNote}
                            maxLength={1000}
                          />
                        )}
                        {manager && ["assigned", "in_progress"].includes(trip.status) && (
                          <VisitAction
                            title="Cancel trip"
                            disabled={busy || note.trim().length < 3}
                            onPress={() =>
                              void run(() => changeLifecycle("cancel"), false)
                            }
                          />
                        )}
                        {manager && trip.status === "in_progress" && (
                          <VisitAction
                            title="Send trip update"
                            disabled={busy || note.trim().length < 3}
                            onPress={() =>
                              void run(() => changeLifecycle("update_active"), false)
                            }
                          />
                        )}
                        {manager && trip.status === "submitted_for_review" && (
                          <>
                            <VisitAction
                              title="Open evidence review in browser"
                              disabled={busy}
                              onPress={openPlanner}
                            />
                            <VisitAction
                              title="Request corrections"
                              disabled={busy || note.trim().length < 3}
                              onPress={() =>
                                void run(
                                  () => changeLifecycle("request_corrections"),
                                  false
                                )
                              }
                            />
                            <VisitAction
                              title="Verify evidence and close"
                              disabled={busy}
                              onPress={() =>
                                void run(() => changeLifecycle("close"), false)
                              }
                            />
                          </>
                        )}
                        {trip.ownerUserId === userId &&
                          trip.status === "corrections_requested" && (
                            <>
                              <VisitAction
                                title="Open visit evidence in browser"
                                disabled={busy}
                                onPress={openPlanner}
                              />
                              <VisitAction
                                title="Resubmit corrected trip"
                                disabled={busy || note.trim().length < 3}
                                onPress={() =>
                                  void run(() => changeLifecycle("resubmit"), false)
                                }
                              />
                            </>
                          )}
                      </View>
                    )}
                  {canEdit && (
                    <VisitAction
                      title="Edit itinerary"
                      disabled={busy || savedReview}
                      onPress={() => editTrip(detail)}
                    />
                  )}
                  {trip.ownerUserId === userId &&
                    (trip.status === "draft" || trip.status === "changes_requested") && (
                      <VisitAction
                        disabled={busy || savedReview}
                        primary
                        title="Submit for approval"
                        onPress={() => void run(() => client.submitTrip(trip.id))}
                      />
                    )}
                  {reviewing &&
                    !savedReview &&
                    (decision ? (
                      <View style={styles.tripSummary}>
                        <Text accessibilityRole="header" style={styles.sectionTitle}>
                          {decisions[decision].action}
                        </Text>
                        <TextInput
                          style={styles.input}
                          accessibilityLabel="Decision note"
                          placeholder={
                            decision === "approved"
                              ? "Decision note (optional)"
                              : "Decision reason (required)"
                          }
                          placeholderTextColor={theme.colors.textMuted}
                          value={note}
                          onChangeText={setNote}
                          editable={!busy}
                          maxLength={1000}
                        />
                        <View style={styles.actions}>
                          <VisitAction
                            title={decisions[decision].confirm}
                            primary
                            disabled={
                              busy || (decision !== "approved" && note.trim().length < 3)
                            }
                            onPress={() =>
                              void run(() =>
                                client.decideTrip(
                                  trip.id,
                                  decision,
                                  note,
                                  trip.submittedAt
                                )
                              )
                            }
                          />
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ disabled: busy }}
                            disabled={busy}
                            style={styles.textAction}
                            onPress={() => {
                              setDecision(null);
                              setNote("");
                            }}
                          >
                            <Text style={styles.actionText}>Cancel decision</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : (
                      <View style={styles.tripSummary}>
                        <View style={styles.actions}>
                          <VisitAction
                            primary
                            title={decisions.approved.action}
                            disabled={busy}
                            onPress={() => setDecision("approved")}
                          />
                        </View>
                        <View style={styles.actions}>
                          {(["changes_requested", "rejected"] as const).map((choice) => (
                            <Pressable
                              key={choice}
                              accessibilityRole="button"
                              accessibilityState={{ disabled: busy }}
                              disabled={busy}
                              style={styles.textAction}
                              onPress={() => setDecision(choice)}
                            >
                              <Text style={styles.actionText}>
                                {decisions[choice].action}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      </View>
                    ))}
                  <View style={styles.actions}>
                    <Pressable
                      accessibilityRole="button"
                      style={styles.textAction}
                      onPress={openPlanner}
                    >
                      <Text style={styles.actionText}>Open map and schedule planner</Text>
                    </Pressable>
                    {!!detail.auditEvents?.length && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: showAudit }}
                        style={styles.textAction}
                        onPress={() => setShowAudit((value) => !value)}
                      >
                        <Text style={styles.actionText}>
                          {showAudit ? "Hide trip activity" : "Trip activity"}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                  {showAudit &&
                    detail.auditEvents?.map((event) => (
                      <Text key={event.id} style={styles.meta}>
                        {event.eventType.replaceAll("_", " ")} ·{" "}
                        {new Date(event.createdAt).toLocaleDateString()} {event.note}
                      </Text>
                    ))}
                </>
              ) : (
                (!tripId || editing) && (
                  <>
                    <View style={styles.formGrid}>
                      {(
                        [
                          ["title", "Trip title"],
                          ["purpose", "Purpose"],
                          ["startDate", "Start date (YYYY-MM-DD)"],
                          ["endDate", "End date (YYYY-MM-DD)"],
                        ] as const
                      ).map(([key, label]) => (
                        <View
                          key={key}
                          style={
                            key === "startDate" || key === "endDate"
                              ? styles.dateField
                              : styles.fullField
                          }
                        >
                          <Text style={styles.label}>{label.split(" (")[0]}</Text>
                          <View style={styles.inputRow}>
                            <TextInput
                              accessibilityLabel={label}
                              editable={!busy}
                              autoCapitalize={key.endsWith("Date") ? "none" : "sentences"}
                              multiline={key === "purpose"}
                              maxLength={
                                key === "title" ? 160 : key === "purpose" ? 1000 : 10
                              }
                              value={fields[key]}
                              placeholder={
                                key.endsWith("Date") ? "YYYY-MM-DD" : undefined
                              }
                              placeholderTextColor={theme.colors.textMuted}
                              style={[styles.input, styles.flexInput]}
                              onChangeText={(value) =>
                                setFields((current) => ({ ...current, [key]: value }))
                              }
                            />
                            {(key === "startDate" || key === "endDate") && (
                              <DateAction
                                label={
                                  key === "startDate"
                                    ? "Choose start date"
                                    : "Choose end date"
                                }
                                value={fields[key] || fields.startDate}
                                disabled={busy}
                                select={(date) =>
                                  setFields((current) => ({
                                    ...current,
                                    [key]: localDate(date),
                                  }))
                                }
                              />
                            )}
                          </View>
                          {showFieldErrors && fieldErrors[key] && (
                            <Text accessibilityRole="alert" style={styles.error}>
                              {fieldErrors[key]}
                            </Text>
                          )}
                        </View>
                      ))}
                    </View>
                    <RouteEditor value={route} change={setRoute} disabled={busy} />
                    <ActionRow
                      icon="store"
                      title={
                        stops.length
                          ? "Select stops · " + stops.length + " selected"
                          : "Select stops"
                      }
                      onPress={() => setPickingStops(true)}
                      disabled={busy}
                    />
                    {stops.length > 0 && (
                      <StopEditor
                        ids={stops}
                        schedule={schedule}
                        startDate={fields.startDate}
                        disabled={busy}
                        reorder={setStops}
                        update={(id, stop) =>
                          setSchedule((current) => ({ ...current, [id]: stop }))
                        }
                      />
                    )}
                  </>
                )
              )}
            </View>
          )
        }
        ListFooterComponent={
          !detail || editing ? (
            <View style={styles.group}>
              {pickingStops && storeError && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {storeError}
                </Text>
              )}
              {pickingStops &&
              (loadingStores ||
                storeSearch.trim() !== search ||
                storeError ||
                storeCursor) ? (
                <VisitAction
                  title={
                    loadingStores || storeSearch.trim() !== search
                      ? "Loading stores…"
                      : storeError
                        ? "Retry loading stores"
                        : "Load more stores"
                  }
                  disabled={loadingStores || storeSearch.trim() !== search || busy}
                  onPress={() => {
                    setLoadingStores(true);
                    setStoreRequest({
                      cursor: storeError
                        ? storeRequest.cursor
                        : (storeCursor ?? undefined),
                    });
                  }}
                />
              ) : null}
              {pickingStops && (
                <VisitAction
                  title="Done"
                  primary
                  onPress={() => setPickingStops(false)}
                />
              )}
              {!pickingStops && manager && !tripId && !detail && (
                <View style={styles.group}>
                  <Text style={styles.label}>Assigned employee</Text>
                  {teamLoading && <Text style={styles.meta}>Loading team…</Text>}
                  {teamError && (
                    <VisitAction
                      title="Retry loading team"
                      onPress={() => setTeamAttempt(teamAttempt + 1)}
                    />
                  )}
                  {!teamLoading && !teamError && employees.length === 0 && (
                    <Text style={styles.meta}>
                      No active employees are assigned to your team.
                    </Text>
                  )}
                  {employees.map((employee) => (
                    <VisitAction
                      key={employee.userId}
                      title={employee.fullName || employee.userId}
                      primary={employee.userId === employeeId}
                      disabled={busy}
                      onPress={() => setEmployeeId(employee.userId)}
                    />
                  ))}
                </View>
              )}
              {!pickingStops && !manager && !tripId && !detail && (
                <>
                  <ActionRow
                    icon="trips"
                    title="Save unfinished draft on device"
                    disabled={busy}
                    onPress={() =>
                      void run(async () => {
                        await saveTripFormDraft(draftScope, {
                          fields,
                          stops,
                          route,
                          schedule,
                        });
                        setDraftMessage(
                          "Saved on this device. Reopen New trip request to continue."
                        );
                      }, false)
                    }
                  />
                  {draftMessage && (
                    <Text accessibilityLiveRegion="polite" style={styles.label}>
                      {draftMessage}
                    </Text>
                  )}
                </>
              )}
              {!pickingStops && (!tripId || editing) && (
                <>
                  {showFieldErrors && Object.keys(fieldErrors).length > 0 && (
                    <Text accessibilityRole="alert" style={styles.error}>
                      Check the highlighted trip fields.
                    </Text>
                  )}
                  {error && (
                    <Text accessibilityRole="alert" style={styles.error}>
                      {error}
                    </Text>
                  )}
                  <VisitAction
                    primary
                    title={
                      manager && !tripId && !detail
                        ? "Assign trip"
                        : assignedEdit
                          ? "Save assigned trip"
                          : "Save trip draft"
                    }
                    disabled={
                      busy ||
                      !fields.title.trim() ||
                      stops.length === 0 ||
                      (manager && !tripId && !detail && !employeeId)
                    }
                    onPress={() => {
                      setShowFieldErrors(true);
                      if (Object.keys(fieldErrors).length) return;
                      void run(async () => {
                        if (fields.purpose.trim().length < 3)
                          throw new Error(
                            "Describe the trip purpose in at least three characters."
                          );
                        const plan = {
                          ...fields,
                          ...buildItinerary(route, stops, schedule, fields.startDate, fields.endDate),
                        };
                        let saved: RawTripDetailResponse;
                        if (manager && !tripId && !detail) {
                          const assigned = await client.assignTrip(employeeId, plan);
                          saved = await client.getTripReview(assigned.id);
                        } else if (assignedEdit && trip?.updatedAt) {
                          await client.runAssignedTripAction(trip.id, {
                            action: "edit",
                            expectedUpdatedAt: trip.updatedAt,
                            plan,
                          });
                          saved = await client.getTripReview(trip.id);
                        } else {
                          saved = await client.saveTripDraft(plan, trip?.id);
                        }
                        setDetail(saved);
                        setEditing(false);
                        if (!tripId) {
                          try {
                            await clearTripFormDraft(draftScope);
                          } catch {
                            setError(
                              "Trip saved to the server. The old device draft could not be cleared."
                            );
                          }
                        }
                      }, false);
                    }}
                  />
                  <Pressable
                    accessibilityRole="button"
                    style={styles.textAction}
                    onPress={openPlanner}
                  >
                    <Text style={styles.actionText}>Open map planner on the web</Text>
                  </Pressable>
                </>
              )}
            </View>
          ) : undefined
        }
      />
    </KeyboardAvoidingView>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    container: { flex: 1 },
    page: {
      padding: 20,
      paddingBottom: 32,
      gap: 12,
      width: "100%",
      maxWidth: 720,
      alignSelf: "center",
    },
    group: { gap: 12 },
    formGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
    dateField: { flexGrow: 1, flexBasis: 154, gap: 4 },
    fullField: { width: "100%", gap: 4 },
    inputRow: {
      flexDirection: "row",
      alignItems: "center",
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.borderStrong,
      backgroundColor: theme.colors.surfaceCard,
    },
    flexInput: { flex: 1, borderWidth: 0, fontSize: 16, minWidth: 0 },
    tripSummary: { gap: theme.space.sm },
    inline: { flexDirection: "row", alignItems: "center", gap: theme.space.sm },
    status: { color: theme.colors.primary, fontWeight: "600", flexShrink: 1 },
    body: { color: theme.colors.textPrimary, fontSize: theme.type.body },
    bodyStrong: {
      color: theme.colors.textPrimary,
      fontSize: theme.type.body,
      fontWeight: "600",
    },
    meta: { color: theme.colors.textSecondary, fontSize: theme.type.supporting },
    sectionTitle: {
      color: theme.colors.textPrimary,
      fontSize: theme.type.section,
      fontWeight: "700",
    },
    stopRow: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 52,
      gap: theme.space.md,
      paddingVertical: theme.space.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSubtle,
    },
    stopIcon: {
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: theme.radii.input,
      backgroundColor: theme.colors.primarySoft,
    },
    stopInfo: { flex: 1, gap: 2 },
    skeletonStatus: { height: 16, width: 96, backgroundColor: theme.colors.primarySoft },
    skeletonDetails: {
      height: 36,
      width: "65%",
      backgroundColor: theme.colors.primarySoft,
    },
    skeletonStop: { height: 32, width: "65%", backgroundColor: theme.colors.primarySoft },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.sm },
    textAction: {
      minHeight: theme.control.target,
      justifyContent: "center",
      padding: theme.space.sm,
    },
    actionText: {
      color: theme.colors.link,
      fontSize: theme.type.supporting,
      fontWeight: "600",
    },
    label: { fontWeight: "600", color: theme.colors.textPrimary },
    input: {
      minHeight: 48,
      borderWidth: 1,
      borderColor: theme.colors.borderStrong,
      backgroundColor: theme.colors.surfaceCard,
      color: theme.colors.textPrimary,
      borderRadius: 8,
      padding: 8,
    },
    error: { color: theme.colors.dangerText },
  })
);
