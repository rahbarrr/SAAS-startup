import { formatTimestamp } from "../services/formatting";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { NativeIcon } from "../components/NativeIcon";
import { ActionRow } from "../components/ActionRow";
import { SafeAreaView } from "react-native-safe-area-context";
import { hasStoreCoordinates, openStoreDirections } from "../services/directions";
import { TripMap } from "../components/TripMap";
import * as Location from "expo-location";
import { assessCheckIn } from "../services/locationFix";
import { captureCheckoutLocation, foregroundFix } from "../services/checkoutLocation";
import { VisitDuration } from "../components/VisitDuration";
import { VisitAction } from "../components/VisitAction";
import NetInfo from "@react-native-community/netinfo";
import React, {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import {
  Alert,
  AppState,
  KeyboardAvoidingView,
  Modal,
  ScrollView,
  Platform,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  TextInput,
  View,
} from "react-native";
import { GeofenceConsentModal } from "../components/GeofenceConsentModal";
import { GeofenceStatusBanner } from "../components/GeofenceStatusBanner";
import { LiveTrackingBar } from "../components/LiveTrackingBar";
import { CheckInModal } from "../components/CheckInModal";
import { UnplannedStopForm } from "../components/UnplannedStopForm";
import { VisitChecklist } from "../components/VisitChecklist";
import {
  MobileConnectionError,
  MobileRequestError,
  type FieldTrackMobileApiClient,
  type MobileVisitSummary,
} from "../services/api";
import { observeOriginDeparture } from "../services/originDeparture";
import { ConsentManager } from "../services/consent";
import { GeofenceManager, reminderProviderWarning } from "../services/geofencing";
import { LiveTrackingManager } from "../services/liveTracking";
import {
  canRecoverUnverifiedCheckIn,
  discardFailedVisitOperation,
  recoverUnverifiedCheckIn,
  listVisitOperations,
  outboxScope,
  queueVisitOperation,
  retryVisitOperation,
  subscribeToVisitOutbox,
  syncVisitOperations,
  type VisitOutboxRow,
} from "../services/visitOutbox";
import {
  loadActiveVisitSnapshot,
  loadVisitNoteDraft,
  saveActiveVisitSnapshot,
  saveVisitNoteDraft,
} from "../services/visitDrafts";
import { createThemedStyles } from "../theme";
import type {
  GeofenceConsentState,
  MobileJourneyMilestone,
  MobileTrip,
  MobileTripStop,
} from "../types";

export interface ActiveTripScreenProps {
  trip: MobileTrip;
  apiClient: FieldTrackMobileApiClient;
  currentUserId?: string;
  employeeWorkspace?: boolean;
  usingCachedTrip?: boolean;
  checkInStopId?: string;
  onCheckInRequestHandled?: () => void;
  onBackToTrips?: () => void;
  onTripUnavailable?: () => void;
  onTripUpdated?: (updatedTrip: MobileTrip) => void;
}

export function ActiveTripScreen({
  trip,
  apiClient,
  currentUserId,
  employeeWorkspace = false,
  usingCachedTrip = false,
  checkInStopId,
  onCheckInRequestHandled,
  onBackToTrips,
  onTripUnavailable,
  onTripUpdated,
}: ActiveTripScreenProps): React.JSX.Element {
  const { styles, theme } = useStyles();
  const [reportedMilestone, setReportedMilestone] = useState<{
    tripId: string;
    event: MobileJourneyMilestone;
  } | null>(null);
  const [routeOpen, setRouteOpen] = useState(false);
  const [journeyBusy, setJourneyBusy] = useState(false);
  const [journeyError, setJourneyError] = useState<string | null>(null);
  const milestones = [...(trip.journeyMilestones ?? [])];
  if (
    reportedMilestone?.tripId === trip.id &&
    !milestones.some((event) => event.id === reportedMilestone.event.id)
  ) {
    milestones.push(reportedMilestone.event);
  }
  const origin = trip.startLocation?.trim().toLowerCase();
  const destination = trip.destinationCity?.trim().toLowerCase();
  const canReportJourney =
    trip.journeyMilestones !== undefined &&
    trip.ownerUserId === currentUserId &&
    trip.status !== "completed" &&
    origin &&
    destination &&
    origin !== "not specified" &&
    destination !== "not specified" &&
    origin !== destination &&
    !milestones.some((event) => event.kind === "arrival");
  const nextMilestone = milestones.some((event) => event.kind === "departure")
    ? "arrival"
    : "departure";

  const departureMonitor = useRef<AbortController | null>(null);
  useEffect(
    () => () => departureMonitor.current?.abort(),
    [trip.id, trip.status, currentUserId]
  );
  const canVerifyOrigin =
    canReportJourney &&
    nextMilestone === "departure" &&
    trip.origin &&
    (trip.travelMode === "car" || trip.travelMode === "bus") &&
    !usingCachedTrip;

  async function verifyOriginDeparture() {
    if (!canVerifyOrigin || !trip.origin || departureMonitor.current || journeyBusy)
      return;
    const monitor = new AbortController();
    departureMonitor.current = monitor;
    setJourneyBusy(true);
    setJourneyError(null);
    try {
      const fixes = await observeOriginDeparture(trip.origin, monitor.signal);
      if (monitor.signal.aborted || AppState.currentState !== "active") return;
      const event = await apiClient.recordJourneyMilestone(trip.id, "departure", fixes);
      if (!monitor.signal.aborted) setReportedMilestone({ tripId: trip.id, event });
    } catch (error) {
      if (!monitor.signal.aborted)
        setJourneyError(
          error instanceof MobileConnectionError
            ? "Reconnect and restart verification or report departure manually."
            : error instanceof Error
              ? error.message
              : "Could not verify departure."
        );
    } finally {
      departureMonitor.current = null;
      setJourneyBusy(false);
    }
  }

  async function reportJourneyMilestone(kind: MobileJourneyMilestone["kind"]) {
    if (journeyBusy) return;
    setJourneyBusy(true);
    setJourneyError(null);
    try {
      const event = await apiClient.recordJourneyMilestone(trip.id, kind);
      setReportedMilestone({ tripId: trip.id, event });
      onTripUpdated?.({
        ...trip,
        journeyMilestones: [
          ...milestones.filter((previous) => previous.id !== event.id),
          event,
        ],
      });
    } catch (error) {
      if (error instanceof MobileConnectionError && scope) {
        try {
          await queueVisitOperation(scope, `milestone:${trip.id}:${kind}`, trip.id, {
            kind: "journey-milestone",
            milestone: kind,
          });
        } catch {
          setJourneyError("Could not save this milestone on the device. Try again.");
        }
      } else {
        setJourneyError(
          error instanceof Error ? error.message : "Could not record the milestone."
        );
      }
    } finally {
      setJourneyBusy(false);
    }
  }

  const [consentState, setConsentState] = useState<GeofenceConsentState>({
    consented: false,
    consentedAt: null,
    revokedAt: null,
    foregroundGranted: false,
    backgroundGranted: false,
  });
  const [isMonitoring, setIsMonitoring] = useState(false);
  const [monitoredCount, setMonitoredCount] = useState(0);
  const scope = currentUserId ? outboxScope(apiClient, currentUserId) : null;
  const [providerWarning, setProviderWarning] = useState<string | null>(null);
  const [reminderRevision, setReminderRevision] = useState(0);
  useEffect(() => {
    if (!isMonitoring || usingCachedTrip) {
      setProviderWarning(null);
      return;
    }
    let request = 0;
    let unavailable = false;
    async function checkProvider() {
      const generation = ++request;
      const warning = await reminderProviderWarning();
      if (generation !== request) return;
      setProviderWarning(warning);
      // A request made while the provider was off may have been discarded.
      if (unavailable && !warning) setReminderRevision((value) => value + 1);
      unavailable = !!warning;
    }
    void checkProvider();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void checkProvider();
    });
    return () => {
      request++;
      listener.remove();
    };
  }, [isMonitoring, usingCachedTrip, scope, trip.id]);
  const [modalVisible, setModalVisible] = useState(false);
  const [confirmedVisitId, setActiveVisitId] = useState<string | null>(null);
  const [acceptedVisit, setAcceptedVisit] = useState<MobileVisitSummary | null>(null);
  const [isProcessingManual, setIsProcessingManual] = useState(false);
  const [visitNotes, setVisitNotes] = useState("");
  const [visitLookupError, setVisitLookupError] = useState<string | null>(null);
  const [isLoadingVisit, setIsLoadingVisit] = useState(Boolean(currentUserId));

  const [pending, setPending] = useState<VisitOutboxRow[]>([]);
  const localCheckIn = pending.find(
    (row) =>
      !row.failure &&
      (row.id.startsWith("checkin:") || row.id.startsWith("manual-visit:"))
  );
  const localStopId = localCheckIn?.id.split(":")[1];
  const activeVisitId = confirmedVisitId ?? (localStopId ? `local:${localStopId}` : null);
  const failedOperation = pending.find((row) => row.failure);
  const [recovery, setRecovery] = useState<{ operationId: string; reason: string }>();
  const [recovering, setRecovering] = useState(false);
  const recoveryReason =
    recovery?.operationId === failedOperation?.id ? (recovery?.reason ?? "") : "";
  const [readyNotesVisitId, setReadyNotesVisitId] = useState<string | null>(null);
  const [noteSaveStatus, setNoteSaveStatus] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const checkoutQueued = pending.some(
    (row) => row.trip_id === trip.id && row.id.startsWith("checkout:")
  );
  const [readyChecklistVisitId, setReadyChecklistVisitId] = useState<string | null>(null);
  const updateCheckoutReadiness = useCallback((visitId: string, ready: boolean) => {
    setReadyChecklistVisitId(ready ? visitId : null);
  }, []);
  const checklistReady = activeVisitId !== null && readyChecklistVisitId === activeVisitId;
  const notesReady = !scope || readyNotesVisitId === activeVisitId;

  useEffect(() => {
    setReadyNotesVisitId(null);
    setNoteSaveStatus("");
    if (!scope || !activeVisitId) return;
    let current = true;
    void loadVisitNoteDraft(scope, activeVisitId)
      .then((saved) => {
        if (!current) return;
        if (saved !== null) setVisitNotes(saved);
      })
      .catch(() => {
        if (current) setNoteSaveStatus("Could not restore notes saved on this device.");
      })
      .finally(() => {
        if (current) setReadyNotesVisitId(activeVisitId);
      });
    return () => {
      current = false;
    };
  }, [scope, activeVisitId]);

  async function saveNotes() {
    if (!scope || !activeVisitId || savingNotes) return;
    setSavingNotes(true);
    try {
      await saveVisitNoteDraft(scope, activeVisitId, visitNotes);
      setNoteSaveStatus("Notes saved on this device.");
    } catch {
      setNoteSaveStatus("Could not save notes on this device. Try again.");
    } finally {
      setSavingNotes(false);
    }
  }

  const [syncRevision, setSyncRevision] = useState(0);

  useEffect(() => {
    if (!scope) return;
    let mounted = true;
    async function readQueue() {
      if (!scope) return;
      const rows = await listVisitOperations(scope);
      if (!mounted) return;
      const next = rows.filter((row) => row.trip_id === trip.id);
      setPending((previous) =>
        previous.length === next.length &&
        previous.every((row, index) => {
          const replacement = next[index];
          return (
            row.id === replacement?.id &&
            row.payload === replacement.payload &&
            row.attempts === replacement.attempts &&
            row.next_attempt === replacement.next_attempt &&
            row.failure === replacement.failure
          );
        })
          ? previous
          : next
      );
    }
    const refresh = () => {
      void readQueue().catch(() => {});
    };
    const unsubscribe = subscribeToVisitOutbox((completedTripId) => {
      if (completedTripId === trip.id) setSyncRevision((revision) => revision + 1);
      refresh();
    });
    refresh();
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [scope, trip.id]);

  const [tripRefreshError, setTripRefreshError] = useState<string | null>(null);
  const [tripRefreshAttempt, setTripRefreshAttempt] = useState(0);

  useEffect(() => {
    if ((!syncRevision && !usingCachedTrip) || !onTripUpdated) return;
    let mounted = true;
    let refreshing = false;
    async function refreshTrip() {
      if (!mounted || refreshing || !onTripUpdated) return;
      refreshing = true;
      try {
        const updated = await apiClient.getExecutableTrip(trip.id);
        if (!mounted) return;
        setTripRefreshError(null);
        onTripUpdated(updated);
        if (updated.status === "completed") {
          await GeofenceManager.stopGeofencing();
          await LiveTrackingManager.stopTracking(apiClient, "Trip completed");
        }
      } catch (cause) {
        if (!mounted) return;
        if (
          cause instanceof MobileRequestError &&
          [403, 404, 409].includes(cause.status)
        ) {
          onTripUnavailable?.();
          return;
        }
        if (usingCachedTrip) setTripRefreshError("Could not reconnect to this trip.");
      } finally {
        refreshing = false;
      }
    }

    if (syncRevision || tripRefreshAttempt) void refreshTrip();
    const removeNetworkListener = usingCachedTrip
      ? NetInfo.addEventListener((state) => {
          if (state.isConnected && AppState.currentState === "active")
            void refreshTrip();
        })
      : undefined;
    const appState = usingCachedTrip
      ? AppState.addEventListener("change", (state) => {
          if (state === "active") void refreshTrip();
        })
      : undefined;
    return () => {
      mounted = false;
      removeNetworkListener?.();
      appState?.remove();
    };
  }, [
    apiClient,
    onTripUnavailable,
    onTripUpdated,
    syncRevision,
    trip.id,
    tripRefreshAttempt,
    usingCachedTrip,
  ]);

  // GPS Check-in Modal state
  const [selectedStopForCheckIn, setSelectedStopForCheckIn] =
    useState<MobileTripStop | null>(null);
  const [checkInCoords, setCheckInCoords] = useState<Location.LocationObject | null | undefined>();
  const gpsRequest = useRef(0);
  useEffect(() => () => { gpsRequest.current += 1; }, []);

  useEffect(() => {
    let mounted = true;

    async function init() {
      const state = await ConsentManager.getConsentState(scope);
      if (!mounted || usingCachedTrip) return;
      setConsentState(state);

      if (
        trip.status !== "completed" &&
        state.consented &&
        state.foregroundGranted &&
        state.backgroundGranted
      ) {
        try {
          const res = await GeofenceManager.registerTripGeofences(trip, {
            currentUserId,
            scope,
          });
          if (mounted) {
            setIsMonitoring(res.registeredCount > 0);
            setMonitoredCount(res.registeredCount);
          }
        } catch {
          if (mounted) setIsMonitoring(false);
        }
      } else if (mounted) {
        setIsMonitoring(false);
        setMonitoredCount(0);
      }
    }

    init();

    return () => {
      mounted = false;
    };
  }, [trip, usingCachedTrip, currentUserId, scope, reminderRevision]);

  const applyVisit = useEffectEvent((visit: MobileVisitSummary | null) => {
    setAcceptedVisit(visit);
    if ((visit?.id ?? null) !== confirmedVisitId) {
      setActiveVisitId(visit?.id ?? null);
      setVisitNotes(visit?.notes ?? "");
    }
  });

  useEffect(() => {
    if (!currentUserId || !scope) return;
    let current = true;
    async function restoreVisit() {
      if (!currentUserId || !scope) return;
      try {
        if (usingCachedTrip && !syncRevision) {
          const saved = await loadActiveVisitSnapshot(scope, trip.id);
          if (saved && trip.stops.some((stop) => stop.id === saved.tripStopId)) {
            applyVisit(saved);
            return;
          }
        }
        const visits = await apiClient.listVisits(currentUserId, "in_progress");
        if (!current) return;
        const visit =
          visits.find((item) => trip.stops.some((stop) => stop.id === item.tripStopId)) ??
          null;
        await saveActiveVisitSnapshot(scope, trip.id, visit).catch(() => {});
        if (!current) return;
        applyVisit(visit);
        setVisitLookupError(null);
      } catch (error) {
        const saved =
          error instanceof MobileConnectionError
            ? await loadActiveVisitSnapshot(scope, trip.id).catch(() => null)
            : null;
        if (!current) return;
        if (saved && trip.stops.some((stop) => stop.id === saved.tripStopId)) {
          applyVisit(saved);
          setVisitLookupError(null);
        } else {
          if (!(error instanceof MobileConnectionError)) applyVisit(null);
          setVisitLookupError(
            error instanceof Error ? error.message : "Could not restore visit."
          );
        }
      } finally {
        if (current) setIsLoadingVisit(false);
      }
    }
    void restoreVisit();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void restoreVisit();
    });
    return () => {
      current = false;
      subscription.remove();
    };
  }, [
    apiClient,
    currentUserId,
    scope,
    trip.id,
    trip.stops,
    syncRevision,
    usingCachedTrip,
  ]);

  const handleConsentUpdated = async (newState: GeofenceConsentState) => {
    setConsentState(newState);
    if (
      trip.status !== "completed" &&
      newState.consented &&
      newState.foregroundGranted &&
      newState.backgroundGranted
    ) {
      try {
        const res = await GeofenceManager.registerTripGeofences(trip, {
          currentUserId,
          scope,
        });
        setIsMonitoring(res.registeredCount > 0);
        setMonitoredCount(res.registeredCount);
      } catch (err) {
        Alert.alert(
          "Registration Error",
          err instanceof Error ? err.message : "Failed to register geofences"
        );
      }
    } else {
      await GeofenceManager.stopGeofencing();
      setIsMonitoring(false);
      setMonitoredCount(0);
    }
  };

  const handleRevokeConsent = async () => {
    Alert.alert(
      "Revoke location consent?",
      "Nearby store reminders and any active trip GPS session will be turned off.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Revoke",
          style: "destructive",
          onPress: async () => {
            const state = await ConsentManager.revokeConsent();
            await GeofenceManager.stopGeofencing();
            await LiveTrackingManager.stopTracking(apiClient, "Consent revoked");
            setIsMonitoring(false);
            setMonitoredCount(0);
            setConsentState(state);
          },
        },
      ]
    );
  };

  const handleOpenCheckInModal = useCallback(async (stop: MobileTripStop) => {
    const request = ++gpsRequest.current;
    setCheckInCoords(undefined);
    setSelectedStopForCheckIn(stop);
    let fix: Location.LocationObject | null = null;
    try {
      if (await Location.hasServicesEnabledAsync()) {
        fix = await Location.getLastKnownPositionAsync({ maxAge: 30_000 });
      }
    } catch {
      // A missing fix leaves Retry GPS available without prompting on entry.
    }
    if (request === gpsRequest.current) setCheckInCoords(fix);
  }, []);

  useEffect(() => {
    if (!checkInStopId || isLoadingVisit) return;
    onCheckInRequestHandled?.();
    if (
      trip.ownerUserId !== currentUserId ||
      trip.status === "completed" ||
      activeVisitId ||
      pending.length ||
      visitLookupError ||
      selectedStopForCheckIn
    )
      return;
    const stop = trip.stops.find(
      ({ id, status }) => id === checkInStopId && status === "planned"
    );
    if (stop) void handleOpenCheckInModal(stop);
  }, [
    activeVisitId,
    checkInStopId,
    currentUserId,
    handleOpenCheckInModal,
    isLoadingVisit,
    onCheckInRequestHandled,
    pending.length,
    selectedStopForCheckIn,
    trip,
    visitLookupError,
  ]);

  const handleRefreshGpsReading = async () => {
    if (!selectedStopForCheckIn) return;
    const request = ++gpsRequest.current;
    setCheckInCoords(undefined);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (request !== gpsRequest.current) return;
      if (!permission.granted || permission.android?.accuracy === "coarse") {
        setCheckInCoords(null);
        Alert.alert("Location permission denied", "Enable precise location in device settings, then tap Retry GPS.");
        return;
      }
      const fix = await foregroundFix(10_000, (position) =>
        Number.isFinite(position.timestamp) && Math.abs(Date.now() - position.timestamp) <= 5_000
      );
      if (request !== gpsRequest.current) return;
      setCheckInCoords(fix);
      if (!fix) Alert.alert("GPS unavailable", "No fresh location arrived. Move to an open area and retry GPS.");
    } catch {
      if (request !== gpsRequest.current) return;
      setCheckInCoords(null);
      Alert.alert("GPS unavailable", "Move to an open area and tap Retry GPS.");
    }
  };

  const handleRecordUnverifiedVisit = async (reason: string) => {
    if (!scope || !trip.managerAssigned || !selectedStopForCheckIn || isProcessingManual)
      return;
    setIsProcessingManual(true);
    try {
      const stopId = selectedStopForCheckIn.id;
      await queueVisitOperation(scope, `manual-visit:${stopId}`, trip.id, {
        kind: "manual-visit",
        stopId,
        note: reason,
        deviceRecordedAt: new Date().toISOString(),
      });
      setSelectedStopForCheckIn(null);
      void syncVisitOperations(scope, apiClient).catch(() => {});
    } catch (error) {
      Alert.alert(
        "Couldn’t save visit",
        error instanceof Error ? error.message : "Try saving the visit again."
      );
    } finally {
      setIsProcessingManual(false);
    }
  };

  const handleConfirmGpsCheckIn = async () => {
    if (!selectedStopForCheckIn || !checkInCoords || isProcessingManual ||
        activeVisitId || pending.length || trip.status === "completed" ||
        trip.ownerUserId !== currentUserId || visitLookupError || isLoadingVisit) return;
    setIsProcessingManual(true);
    try {
      const permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted || permission.android?.accuracy === "coarse" ||
          AppState.currentState !== "active" || !(await Location.hasServicesEnabledAsync())) {
        setCheckInCoords(null);
        return;
      }
      const issue = assessCheckIn(selectedStopForCheckIn, checkInCoords).issue;
      if (issue) {
        Alert.alert("Check-in unavailable", issue);
        return;
      }
      const params = {
        tripStopId: selectedStopForCheckIn.id,
        latitude: checkInCoords.coords.latitude,
        longitude: checkInCoords.coords.longitude,
        accuracyMeters: checkInCoords.coords.accuracy,
        idempotencyKey: `checkin:${selectedStopForCheckIn.id}`,
        deviceRecordedAt: new Date(checkInCoords.timestamp).toISOString(),
      };
      if (scope) {
        await queueVisitOperation(scope, params.idempotencyKey, trip.id, {
          kind: "check-in",
          params,
          allowStaleLocationReview: trip.managerAssigned === true,
        });
        setVisitNotes("");
        setSelectedStopForCheckIn(null);
        void syncVisitOperations(scope, apiClient).catch(() => {});
        return;
      }
      const res = await apiClient.manualCheckIn(params);
      setActiveVisitId(res.visitId);
      setVisitNotes("");
      setSelectedStopForCheckIn(null);
      if (onTripUpdated) {
        try {
          const refreshed = await apiClient.getExecutableTrip(trip.id);
          onTripUpdated(refreshed);
          if (refreshed.status === "completed") {
            await GeofenceManager.stopGeofencing();
            await LiveTrackingManager.stopTracking(apiClient, "Trip completed");
          }
        } catch {
          // Non-blocking
        }
      }
      Alert.alert(
        "Check-in Confirmed",
        `Checked into ${selectedStopForCheckIn.storeName} successfully.`
      );
    } catch (err) {
      Alert.alert(
        "Check-in Error",
        err instanceof Error ? err.message : "Failed to check in"
      );
    } finally {
      setIsProcessingManual(false);
    }
  };

  const handleArrival = useEffectEvent((stop: MobileTripStop) => {
    if (activeVisitId || selectedStopForCheckIn) return;
    Alert.alert(
      "Nearby store",
      `You are near ${stop.storeName}. Would you like to check in?`,
      [
        { text: "Not Now", style: "cancel" },
        { text: "Check In", onPress: () => void handleOpenCheckInModal(stop) },
      ]
    );
  });
  useEffect(() => GeofenceManager.subscribeToArrival((stop) => handleArrival(stop)), []);

  const canEditNotes = notesReady && !savingNotes && !isProcessingManual && !checkoutQueued;
  const awaitingAssignedChecklist = Boolean(
    trip.managerAssigned &&
    trip.executionChecklist === undefined &&
    activeVisitId?.startsWith("local:")
  );
  const canCheckout = !awaitingAssignedChecklist && canEditNotes && checklistReady && !failedOperation;

  const handleManualCheckOut = async () => {
    if (!activeVisitId || !canCheckout) return;
    setIsProcessingManual(true);
    try {
      const location = await captureCheckoutLocation();
      const params = {
        visitId: activeVisitId,
        notes: visitNotes.trim(),
        idempotencyKey: `checkout:${activeVisitId}`,
        latitude: location?.coords.latitude ?? null,
        longitude: location?.coords.longitude ?? null,
        accuracyMeters: location?.coords.accuracy ?? null,
        deviceRecordedAt: new Date(location?.timestamp ?? Date.now()).toISOString(),
      };
      if (scope) {
        await queueVisitOperation(scope, params.idempotencyKey, trip.id, {
          kind: "check-out",
          params,
        });
        void syncVisitOperations(scope, apiClient).catch(() => {});
        return;
      }
      await apiClient.manualCheckOut(params);
      setActiveVisitId(null);
      setVisitNotes("");
      if (onTripUpdated) {
        try {
          const refreshed = await apiClient.getExecutableTrip(trip.id);
          onTripUpdated(refreshed);
          if (refreshed.status === "completed") {
            await GeofenceManager.stopGeofencing();
            await LiveTrackingManager.stopTracking(apiClient, "Trip completed");
          }
        } catch {
          // Non-blocking
        }
      }
      Alert.alert("Check-out Recorded", "Visit completed and submitted for review.");
    } catch (err) {
      Alert.alert(
        "Check-out Error",
        err instanceof Error ? err.message : "Failed to check out"
      );
    } finally {
      setIsProcessingManual(false);
    }
  };

  const acceptedStopId = acceptedVisit?.tripStopId ?? localStopId;
  const visitStore = trip.stops.find((stop) => stop.id === acceptedStopId);
  const visitedCount = trip.stops.filter((stop) => stop.status === "visited").length;
  const confirmed =
    acceptedVisit?.id === activeVisitId && Boolean(acceptedVisit?.checkedInAt);
  const verified =
    confirmed &&
    acceptedVisit?.verificationStatus === "verified" &&
    acceptedVisit.checkInDeviceTimestamp;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <WorkspaceHeader
        title={activeVisitId ? (visitStore?.storeName ?? "Store visit") : trip.title}
        context={activeVisitId ? "Store visit" : "Trip details"}
        onBack={onBackToTrips}
        action={
          activeVisitId
            ? undefined
            : {
                icon: "trips",
                label: "Open route map",
                onPress: () => setRouteOpen(true),
              }
        }
      />

      {/* Stops List */}
      <FlatList
        data={trip.stops}
        initialNumToRender={5}
        maxToRenderPerBatch={6}
        windowSize={7}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.stopsList}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={
          <>
            {!activeVisitId && (
              <View style={styles.header}>
                {trip.purpose && <Text style={styles.tripTitle}>{trip.purpose}</Text>}
                <Text style={styles.tripMeta}>
                  {trip.status === "in_progress"
                    ? "In progress"
                    : trip.status === "approved"
                      ? "Approved"
                      : "Completed"}
                </Text>
                {trip.stops.length > 0 && (
                  <View
                    accessible
                    accessibilityRole="progressbar"
                    accessibilityLabel="Stops visited"
                    accessibilityValue={{
                      min: 0,
                      max: trip.stops.length,
                      now: visitedCount,
                    }}
                    style={styles.progressTrack}
                  >
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${(100 * visitedCount) / trip.stops.length}%` },
                      ]}
                    />
                  </View>
                )}
                <Text style={styles.tripMeta}>
                  {visitedCount} of {trip.stops.length} stops visited
                </Text>
                {trip.progress && (
                  <Text style={styles.tripMeta}>
                    {trip.progress.remaining} remaining · {trip.progress.skipped} skipped
                    or missed
                    {trip.progress.nextStopId &&
                      " · Next: " +
                        (trip.stops.find((s) => s.id === trip.progress?.nextStopId)
                          ?.storeName ?? "Store") +
                        " · " +
                        (trip.progress.rows.find(
                          (s) => s.id === trip.progress?.nextStopId
                        )?.schedule ?? "Unscheduled")}
                    {trip.progress.estimatedTravelMinutes != null &&
                      ` · Travel ~${trip.progress.estimatedTravelMinutes} min`}
                    {trip.progress.estimatedFinish &&
                      " · Estimated finish " +
                        new Date(trip.progress.estimatedFinish).toLocaleString() +
                        (trip.progress.estimateSource === "road"
                          ? " (road routing)"
                          : trip.progress.estimateSource === "straight_line"
                            ? " (includes straight-line estimates)"
                            : " (schedule)")}
                    {trip.progress.estimatedFinish &&
                      trip.progress.asOf &&
                      " · Updated " + formatTimestamp(trip.progress.asOf)}
                  </Text>
                )}
              </View>
            )}

            {usingCachedTrip && (
              <View accessibilityLiveRegion="polite" style={styles.syncNotice}>
                <Text style={styles.tripMeta}>
                  Showing the last downloaded itinerary. Visit actions sync when the
                  server is reachable.
                </Text>
                {tripRefreshError && (
                  <Text style={styles.errorText}>{tripRefreshError}</Text>
                )}
                <VisitAction
                  title="Retry connection"
                  onPress={() => setTripRefreshAttempt((attempt) => attempt + 1)}
                />
              </View>
            )}
            {scope &&
              trip.managerAssigned &&
              trip.status === "in_progress" &&
              currentUserId &&
              trip.ownerUserId === currentUserId && (
                <UnplannedStopForm
                  key={trip.id}
                  scope={scope}
                  tripId={trip.id}
                  client={apiClient}
                  userId={currentUserId}
                />
              )}
            {pending.length > 0 && (
              <View accessibilityLiveRegion="polite" style={styles.syncNotice}>
                <Text style={styles.tripMeta}>
                  {failedOperation
                    ? "A saved trip action needs attention before syncing can continue."
                    : `${pending.length} trip action(s) saved on this device and awaiting server confirmation.`}
                </Text>
                {scope && failedOperation && (
                  <>
                    <Text accessibilityRole="alert" style={styles.errorText}>
                      {failedOperation.failure}
                    </Text>
                    {trip.managerAssigned &&
                      canRecoverUnverifiedCheckIn(failedOperation) && (
                        <>
                          <TextInput
                            accessibilityLabel="Reason for unverified check-in"
                            placeholder="Reason for unverified check-in"
                            placeholderTextColor={theme.colors.textMuted}
                            style={styles.notesInput}
                            value={recoveryReason}
                            maxLength={1000}
                            editable={!recovering}
                            onChangeText={(reason) =>
                              setRecovery({ operationId: failedOperation.id, reason })
                            }
                          />
                          <VisitAction
                            title="Send unverified check-in for review"
                            disabled={recovering || recoveryReason.trim().length < 3}
                            onPress={() => {
                              setRecovering(true);
                              void recoverUnverifiedCheckIn(
                                scope,
                                failedOperation,
                                recoveryReason
                              )
                                .then(() => {
                                  setRecovery(undefined);
                                  return syncVisitOperations(scope, apiClient);
                                })
                                .catch((error) =>
                                  Alert.alert(
                                    "Could not update saved check-in",
                                    error instanceof Error ? error.message : "Try again."
                                  )
                                )
                                .finally(() => setRecovering(false));
                            }}
                          />
                        </>
                      )}
                    <VisitAction
                      title="Retry sync"
                      disabled={recovering}
                      onPress={() => {
                        void retryVisitOperation(scope, failedOperation.id)
                          .then(() => syncVisitOperations(scope, apiClient))
                          .catch(() =>
                            Alert.alert(
                              "Could not update saved action",
                              "Your action remains saved on this device. Try again."
                            )
                          );
                      }}
                    />
                    <VisitAction
                      title="Discard failed action"
                      disabled={recovering}
                      onPress={() =>
                        Alert.alert(
                          "Discard failed action?",
                          "This removes the saved action from this device.",
                          [
                            { text: "Keep", style: "cancel" },
                            {
                              text: "Discard",
                              style: "destructive",
                              onPress: () => {
                                void discardFailedVisitOperation(
                                  scope,
                                  failedOperation.id
                                ).catch(() =>
                                  Alert.alert(
                                    "Could not update saved action",
                                    "Your action remains saved on this device. Try again."
                                  )
                                );
                              },
                            },
                          ]
                        )
                      }
                    />
                  </>
                )}
              </View>
            )}
            {visitLookupError && (
              <Text accessibilityRole="alert" style={styles.errorText}>
                {visitLookupError}
              </Text>
            )}

            {activeVisitId && (
              <>
                <View style={styles.activeVisitBar}>
                  <View
                    style={[styles.verification, verified && styles.verificationSuccess]}
                    accessibilityLiveRegion="polite"
                  >
                    <NativeIcon
                      name={verified ? "shield" : "visits"}
                      size={18}
                      color={verified ? theme.colors.emeraldText : theme.colors.link}
                    />
                    <Text
                      style={[styles.activeVisitText, verified && styles.verifiedText]}
                    >
                      {checkoutQueued
                        ? "Check-out pending synchronization"
                        : activeVisitId.startsWith("local:")
                          ? "Check-in saved on device · awaiting verification"
                          : verified
                            ? "Geofence verified"
                            : confirmed &&
                                acceptedVisit?.verificationStatus === "pending_review"
                              ? "Unverified · pending manager review"
                              : confirmed
                                ? "Check-in confirmed"
                                : "Checking visit status…"}
                    </Text>
                  </View>
                  {confirmed && acceptedVisit?.checkedInAt && !checkoutQueued && (
                    <VisitDuration checkedInAt={acceptedVisit.checkedInAt} />
                  )}
                  {!checkoutQueued && !checklistReady && (
                    <Text style={styles.tripMeta} accessibilityLiveRegion="polite">
                      Complete the required checklist answers before checking out.
                    </Text>
                  )}
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !canCheckout }}
                    style={[
                      styles.manualCheckoutBtn,
                      !canCheckout && styles.disabledAction,
                    ]}
                    onPress={() =>
                      Alert.alert(
                        "Finish visit",
                        visitStore?.storeName ?? "Complete this store visit?",
                        [
                          { text: "Keep working", style: "cancel" },
                          {
                            text: "Confirm completion",
                            onPress: () => void handleManualCheckOut(),
                          },
                        ]
                      )
                    }
                    disabled={!canCheckout}
                  >
                    <Text style={styles.manualBtnText}>
                      {checkoutQueued
                        ? "Check-out pending"
                        : isProcessingManual
                          ? "Checking out…"
                          : "Complete visit"}
                    </Text>
                  </TouchableOpacity>
                </View>
                {awaitingAssignedChecklist ? (
                  <Text style={styles.tripMeta} accessibilityLiveRegion="polite">
                    Reconnect to sync check-in and load the team checklist before
                    checkout.
                  </Text>
                ) : (
                  <VisitChecklist
                    key={activeVisitId}
                    client={apiClient}
                    visitId={activeVisitId}
                    tripId={trip.id}
                    userId={currentUserId}
                    onCheckoutReady={updateCheckoutReadiness}
                    usingCachedTrip={usingCachedTrip}
                    executionChecklist={trip.executionChecklist}
                  />
                )}
                <View style={styles.notesPanel}>
                  <TextInput
                    accessibilityLabel="Visit notes"
                    placeholder="Visit notes"
                    placeholderTextColor={theme.colors.textMuted}
                    value={notesReady ? visitNotes : ""}
                    editable={canEditNotes}
                    onChangeText={(value) => {
                      setVisitNotes(value);
                      setNoteSaveStatus("");
                    }}
                    maxLength={2000}
                    multiline
                    style={styles.notesInput}
                  />
                  {scope && (
                    <VisitAction
                      title={savingNotes ? "Saving notes…" : "Save notes on device"}
                      onPress={() => void saveNotes()}
                      disabled={!canEditNotes}
                    />
                  )}
                  {noteSaveStatus ? (
                    <Text accessibilityLiveRegion="polite" style={styles.tripMeta}>
                      {noteSaveStatus}
                    </Text>
                  ) : null}
                </View>
              </>
            )}
            <Text accessibilityRole="header" style={styles.timelineHeading}>
              Journey timeline
            </Text>
            {milestones.map((event) => (
              <View key={event.id} style={styles.stopCard}>
                <Text style={styles.storeName}>
                  {event.kind === "departure" ? "Departure" : "Arrival"} ·{" "}
                  {event.placeLabel}
                </Text>
                <Text style={styles.tripMeta}>
                  {event.source === "self_reported"
                    ? "Self-reported by assigned traveler"
                    : event.source === "verified_origin_exit"
                      ? "GPS-verified origin boundary exit"
                      : "Verified at destination store"}
                </Text>
                <Text style={styles.tripMeta}>{formatTimestamp(event.occurredAt)}</Text>
              </View>
            ))}
            {canReportJourney &&
              (pending.some(
                (row) => row.id === `milestone:${trip.id}:${nextMilestone}`
              ) ? (
                <Text style={styles.tripMeta}>
                  {nextMilestone === "departure" ? "Departure" : "Arrival"} saved on this
                  device. The server records the report time when it syncs.
                </Text>
              ) : (
                <VisitAction
                  title={journeyBusy ? "Recording…" : `Report ${nextMilestone}`}
                  disabled={journeyBusy}
                  onPress={() => void reportJourneyMilestone(nextMilestone)}
                />
              ))}
            {canVerifyOrigin &&
              (departureMonitor.current ? (
                <VisitAction
                  title="Stop departure verification"
                  onPress={() => departureMonitor.current?.abort()}
                />
              ) : (
                <View>
                  <Text style={styles.tripMeta}>
                    Start while inside the origin boundary and keep this trip open.
                    Location is checked for up to 10 minutes.
                  </Text>
                  <VisitAction
                    title="Verify departure with GPS"
                    disabled={journeyBusy}
                    onPress={() => void verifyOriginDeparture()}
                  />
                </View>
              ))}
            {journeyError && (
              <Text accessibilityRole="alert" style={styles.tripMeta}>
                {journeyError}
              </Text>
            )}
          </>
        }
        renderItem={({ item }) => (
          <TripStopRow
            item={item}
            current={Boolean(activeVisitId) && acceptedStopId === item.id}
            confirmed={confirmed}
            checkoutQueued={checkoutQueued}
            canCheckIn={
              trip.status !== "completed" && !activeVisitId && pending.length === 0
            }
            checkInDisabled={isProcessingManual || isLoadingVisit}
            onCheckIn={handleOpenCheckInModal}
          />
        )}
        ListFooterComponent={
          <>
            {Platform.OS === "android" && employeeWorkspace && currentUserId &&
              trip.ownerUserId === currentUserId && trip.status === "in_progress" && !usingCachedTrip && (
                <LiveTrackingBar trip={trip} client={apiClient} employeeId={currentUserId} />
              )}
            {!usingCachedTrip && trip.status !== "completed" && (
              <GeofenceStatusBanner
                isMonitoring={isMonitoring}
                monitoredRegionsCount={monitoredCount}
                providerWarning={providerWarning}
                consentState={consentState}
                onOpenSettings={() => setModalVisible(true)}
                onRevokeConsent={handleRevokeConsent}
              />
            )}
          </>
        }
      />

      {routeOpen && (
        <Modal onRequestClose={() => setRouteOpen(false)} animationType="none">
          <SafeAreaView style={styles.routePage}>
            <ScrollView contentContainerStyle={styles.routeContent}>
              <WorkspaceHeader
                title="Route overview"
                context={trip.title + " · " + trip.stops.length + " stops"}
                onBack={() => setRouteOpen(false)}
                backLabel="Back to itinerary"
              />
              <TripMap stops={trip.stops} origin={trip.origin} />
              {trip.stops.map((stop) => (
                <ActionRow
                  key={stop.id}
                  icon="store"
                  title={stop.sequenceNumber + ". " + stop.storeName}
                  detail={[stop.addressLine1, stop.city].filter(Boolean).join(", ")}
                  disabled={!hasStoreCoordinates(stop)}
                  onPress={() => {
                    if (hasStoreCoordinates(stop)) void openStoreDirections(stop).catch(() => Alert.alert("Could not open directions"));
                  }}
                />
              ))}
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}

      {/* GPS Check-In Modal */}
      <CheckInModal
        key={selectedStopForCheckIn?.id ?? "closed"}
        visible={Boolean(selectedStopForCheckIn)}
        stop={selectedStopForCheckIn}
        currentCoords={checkInCoords}
        isSubmitting={isProcessingManual}
        onConfirm={handleConfirmGpsCheckIn}
        onCancel={() => { gpsRequest.current += 1; setSelectedStopForCheckIn(null); }}
        onRetryGps={handleRefreshGpsReading}
        onRecordUnverified={
          scope && trip.managerAssigned ? handleRecordUnverifiedVisit : undefined
        }
      />

      {/* Consent Modal */}
      <GeofenceConsentModal
        visible={modalVisible}
        onClose={() => setModalVisible(false)}
        onConsentUpdated={handleConsentUpdated}
      />
    </KeyboardAvoidingView>
  );
}

const TripStopRow = memo(function TripStopRow({
  item,
  current,
  confirmed,
  checkoutQueued,
  canCheckIn,
  checkInDisabled,
  onCheckIn,
}: {
  item: MobileTripStop;
  current: boolean;
  confirmed: boolean;
  checkoutQueued: boolean;
  canCheckIn: boolean;
  checkInDisabled: boolean;
  onCheckIn: (stop: MobileTripStop) => void;
}) {
  const { styles, theme } = useStyles();
  const hasCoords = hasStoreCoordinates(item);
  const isCurrentStop = current && item.status === "planned";
  const stopStatus = isCurrentStop
    ? checkoutQueued
      ? "Checkout pending"
      : confirmed
        ? "In progress"
        : "Check-in pending"
    : item.status === "visited"
      ? "Visited"
      : item.status === "skipped"
        ? "Skipped"
        : "Planned";
  return (
    <View style={styles.stopCard}>
      <View style={styles.stopHeader}>
        <View
          style={[styles.stopSequence, item.status === "visited" && styles.badgeVisited]}
        >
          {item.status === "visited" ? (
            <NativeIcon name="check" size={18} color={theme.colors.emeraldText} />
          ) : (
            <Text style={styles.stopNumber}>{item.sequenceNumber}</Text>
          )}
        </View>
        <View style={styles.stopInfo}>
          <Text style={styles.storeName}>{item.storeName}</Text>
          <Text style={styles.storeAddress}>
            {item.addressLine1}
            {item.city ? `, ${item.city}` : ""}
          </Text>
        </View>
        <Text
          style={[
            styles.stopStatusBadge,
            item.status === "visited" ? styles.badgeVisited : styles.badgePlanned,
          ]}
        >
          {stopStatus}
        </Text>
      </View>

      <View style={styles.stopFooter}>
        {!hasCoords && <Text style={styles.coordMeta}>Location unavailable</Text>}

        {hasCoords && (
          <TouchableOpacity
            accessibilityRole="button"
            style={styles.directionsBtn}
            onPress={() => {
              void openStoreDirections(item).catch(() =>
                Alert.alert("Directions unavailable")
              );
            }}
          >
            <Text style={styles.directionsText}>Directions</Text>
          </TouchableOpacity>
        )}

        {canCheckIn && item.status === "planned" && (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{
              disabled: checkInDisabled,
            }}
            style={[styles.manualCheckInBtn, checkInDisabled && styles.disabledAction]}
            onPress={() => onCheckIn(item)}
            disabled={checkInDisabled}
          >
            <Text style={styles.manualBtnText}>Check in</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
});

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.canvasBg,
      paddingHorizontal: 16,
      paddingBottom: 4,
    },
    header: {
      backgroundColor: theme.colors.surfaceCard,
      borderRadius: theme.radii.card,
      padding: 14,
      marginBottom: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSubtle,
      gap: 6,
    },
    progressTrack: {
      height: 5,
      borderRadius: 4,
      overflow: "hidden",
      backgroundColor: theme.colors.primarySoft,
    },
    progressFill: { height: "100%", backgroundColor: theme.colors.primary },
    tripTitle: { color: theme.colors.textPrimary, fontSize: 17, fontWeight: "700" },
    tripMeta: { color: theme.colors.textSecondary, fontSize: 13 },
    timelineHeading: {
      color: theme.colors.textPrimary,
      fontWeight: "700",
      fontSize: 19,
      marginVertical: 10,
    },
    errorText: { color: theme.colors.dangerText },
    notesPanel: { gap: 8, marginVertical: 8 },
    syncNotice: {
      backgroundColor: theme.colors.primarySoft,
      borderRadius: theme.radii.card,
      padding: 10,
      gap: 6,
      marginBottom: 8,
    },
    verification: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: theme.colors.primarySoft,
      borderRadius: theme.radii.input,
      padding: 9,
    },
    verificationSuccess: { backgroundColor: theme.colors.emeraldSoft },
    verifiedText: { color: theme.colors.emeraldText },
    disabledAction: { opacity: 0.55 },
    notesInput: {
      width: "100%",
      minHeight: 80,
      padding: 12,
      color: theme.colors.textPrimary,
      backgroundColor: theme.colors.surfaceCard,
      borderWidth: 1,
      borderColor: theme.colors.borderStrong,
      borderRadius: theme.radii.input,
      textAlignVertical: "top",
    },
    activeVisitBar: {
      gap: 10,
      backgroundColor: theme.colors.surfaceCard,
      borderColor: theme.colors.borderSubtle,
      borderWidth: 1,
      borderRadius: theme.radii.card,
      padding: 12,
      marginBottom: 10,
    },
    activeVisitText: {
      flex: 1,
      fontSize: 13,
      fontWeight: "600",
      color: theme.colors.link,
    },
    manualCheckoutBtn: {
      minHeight: 48,
      justifyContent: "center",
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: theme.radii.input,
    },
    routePage: { flex: 1, backgroundColor: theme.colors.canvasBg },
    routeContent: { width: "100%", maxWidth: 720, alignSelf: "center", padding: 16 },
    stopsList: {
      paddingVertical: 8,
    },
    stopCard: {
      paddingVertical: 10,
      paddingLeft: 10,
      marginLeft: 14,
      borderLeftWidth: 1,
      borderColor: theme.colors.borderSubtle,
    },
    stopHeader: {
      flexDirection: "row",
      alignItems: "center",
    },
    stopSequence: {
      width: 28,
      minHeight: 28,
      borderRadius: 14,
      backgroundColor: theme.colors.primarySoft,
      justifyContent: "center",
      alignItems: "center",
      marginRight: 9,
      marginLeft: -24,
    },
    stopInfo: {
      flex: 1,
    },
    storeName: {
      fontSize: 14,
      fontWeight: "600",
      color: theme.colors.textPrimary,
    },
    storeAddress: {
      fontSize: theme.type.supporting,
      color: theme.colors.textSecondary,
      marginTop: 1,
    },
    stopNumber: {
      color: theme.colors.link,
      fontWeight: "600",
      fontSize: theme.type.supporting,
    },
    stopStatusBadge: {
      fontSize: 13,
      flexShrink: 1,
      fontWeight: "600",
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: theme.radii.pill,
    },
    badgeVisited: {
      backgroundColor: theme.colors.emeraldSoft,
      color: theme.colors.emeraldText,
    },
    badgePlanned: {
      backgroundColor: theme.colors.canvasBg,
      color: theme.colors.textSecondary,
    },
    stopFooter: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 6,
      marginLeft: 12,
    },
    coordMeta: {
      fontSize: 11,
      color: theme.colors.textSecondary,
    },
    directionsBtn: { minHeight: 48, justifyContent: "center", paddingHorizontal: 10 },
    directionsText: { color: theme.colors.link, fontWeight: "600", fontSize: 13 },
    manualCheckInBtn: {
      minHeight: 48,
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 16,
      paddingVertical: 11,
      borderRadius: 14,
    },
    manualBtnText: {
      color: theme.colors.onPrimary,
      fontSize: 12,
      fontWeight: "600",
    },
  })
);
