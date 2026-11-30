import { showArrivalNotification } from "../services/arrivalNotifications";
import { TripMap } from "../components/TripMap";
import * as Location from "expo-location";
import { VisitAction } from "../components/VisitAction";
import NetInfo from "@react-native-community/netinfo";
import React, { useEffect, useState } from "react";
import {
  Alert,
  AppState,
  KeyboardAvoidingView,
  Platform,
  FlatList,
  Linking,
  StyleSheet,
  Text,
  TouchableOpacity,
  TextInput,
  View,
} from "react-native";
import { GeofenceConsentModal } from "../components/GeofenceConsentModal";
import { GeofenceStatusBanner } from "../components/GeofenceStatusBanner";
import { CheckInModal } from "../components/CheckInModal";
import { VisitChecklist } from "../components/VisitChecklist";
import { LiveTrackingBar } from "../components/LiveTrackingBar";
import {
  MobileConnectionError,
  MobileRequestError,
  type FieldTrackMobileApiClient,
  type MobileVisitSummary,
} from "../services/api";
import { ConsentManager } from "../services/consent";
import { calculateDistanceMeters, GeofenceManager } from "../services/geofencing";
import { LiveTrackingManager } from "../services/liveTracking";
import {
  discardFailedVisitOperation,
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
import { MOBILE_THEME } from "../theme";
import type {
  GeofenceConsentState,
  LiveTrackingState,
  MobileTrip,
  MobileTripStop,
} from "../types";

export interface ActiveTripScreenProps {
  trip: MobileTrip;
  apiClient: FieldTrackMobileApiClient;
  currentUserId?: string;
  usingCachedTrip?: boolean;
  onBackToTrips?: () => void;
  onSignOut?: () => void;
  onTripUnavailable?: () => void;
  onTripUpdated?: (updatedTrip: MobileTrip) => void;
}

export function ActiveTripScreen({
  trip,
  apiClient,
  currentUserId,
  usingCachedTrip = false,
  onBackToTrips,
  onSignOut,
  onTripUnavailable,
  onTripUpdated,
}: ActiveTripScreenProps): React.JSX.Element {
  const [consentState, setConsentState] = useState<GeofenceConsentState>({
    consented: false,
    consentedAt: null,
    revokedAt: null,
    foregroundGranted: false,
    backgroundGranted: false,
  });
  const [isMonitoring, setIsMonitoring] = useState(false);
  const [monitoredCount, setMonitoredCount] = useState(0);
  const [modalVisible, setModalVisible] = useState(false);
  const [confirmedVisitId, setActiveVisitId] = useState<string | null>(null);
  const [isProcessingManual, setIsProcessingManual] = useState(false);
  const [visitNotes, setVisitNotes] = useState("");
  const [visitLookupError, setVisitLookupError] = useState<string | null>(null);
  const [isLoadingVisit, setIsLoadingVisit] = useState(Boolean(currentUserId));

  const scope = currentUserId ? outboxScope(apiClient, currentUserId) : null;
  const [pending, setPending] = useState<VisitOutboxRow[]>([]);
  const localCheckIn = pending.find(
    (row) => row.trip_id === trip.id && !row.failure && row.id.startsWith("checkin:")
  );
  const activeVisitId =
    confirmedVisitId ?? (localCheckIn ? "local:" + localCheckIn.id.slice(8) : null);
  const failedOperation = pending[0]?.failure ? pending[0] : null;
  const [readyNotesVisitId, setReadyNotesVisitId] = useState<string | null>(null);
  const [noteSaveStatus, setNoteSaveStatus] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const checkoutQueued = pending.some(
    (row) => row.trip_id === trip.id && row.id.startsWith("checkout:")
  );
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
      const current = rows.filter((row) => row.trip_id === trip.id);
      setPending(
        rows[0]?.failure
          ? [rows[0], ...current.filter((row) => row.id !== rows[0]?.id)]
          : current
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
          if (
            state.isConnected &&
            state.isInternetReachable !== false &&
            AppState.currentState === "active"
          )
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
  const [checkInCoords, setCheckInCoords] = useState<{
    latitude: number | null;
    longitude: number | null;
    accuracyMeters: number | null;
  } | null>(null);
  const [distanceToStore, setDistanceToStore] = useState<number | null>(null);

  // Live Tracking state
  const [liveTrackingState, setLiveTrackingState] = useState<LiveTrackingState>(
    LiveTrackingManager.getState()
  );
  const [isTogglingTracking, setIsTogglingTracking] = useState(false);

  useEffect(() => {
    const unsubscribe = LiveTrackingManager.subscribeState((state) => {
      setLiveTrackingState(state);
    });
    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    let mounted = true;

    async function init() {
      const state = await ConsentManager.getConsentState();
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
          });
          if (mounted) {
            setIsMonitoring(res.registeredCount > 0);
            setMonitoredCount(res.registeredCount);
          }
        } catch {
          if (mounted) setIsMonitoring(false);
        }
      }
    }

    init();

    return () => {
      mounted = false;
    };
  }, [trip, usingCachedTrip, currentUserId]);

  useEffect(() => {
    if (!currentUserId || !scope) return;
    let current = true;
    const applyVisit = (visit: MobileVisitSummary | null) => {
      if (!current) return;
      if ((visit?.id ?? null) !== confirmedVisitId) {
        setActiveVisitId(visit?.id ?? null);
        setVisitNotes(visit?.notes ?? "");
      }
    };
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
    confirmedVisitId,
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
      "Nearby store prompts and live trip tracking will be turned off.",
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

  const getCurrentDeviceCoords = async (): Promise<{
    latitude: number | null;
    longitude: number | null;
    accuracyMeters: number | null;
  }> => {
    try {
      const pos = await Location.getLastKnownPositionAsync({ maxAge: 30_000 });
      if (pos?.coords) {
        return {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyMeters: pos.coords.accuracy ?? null,
        };
      }
    } catch {
      // Non-blocking fallback
    }
    return { latitude: null, longitude: null, accuracyMeters: null };
  };

  const handleOpenCheckInModal = async (stop: MobileTripStop) => {
    setCheckInCoords(null);
    setDistanceToStore(null);
    setSelectedStopForCheckIn(stop);
    const coords = await getCurrentDeviceCoords();
    setCheckInCoords(coords);

    if (
      coords.latitude !== null &&
      coords.longitude !== null &&
      stop.latitude !== null &&
      stop.longitude !== null
    ) {
      const dist = calculateDistanceMeters(
        coords.latitude,
        coords.longitude,
        stop.latitude,
        stop.longitude
      );
      setDistanceToStore(dist);
    } else {
      setDistanceToStore(null);
    }
  };

  const handleRefreshGpsReading = async () => {
    if (!selectedStopForCheckIn) return;
    try {
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      if (pos?.coords) {
        const coords = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyMeters: pos.coords.accuracy ?? null,
        };
        setCheckInCoords(coords);
        if (
          selectedStopForCheckIn.latitude !== null &&
          selectedStopForCheckIn.longitude !== null
        ) {
          const dist = calculateDistanceMeters(
            coords.latitude,
            coords.longitude,
            selectedStopForCheckIn.latitude,
            selectedStopForCheckIn.longitude
          );
          setDistanceToStore(dist);
        }
      }
    } catch {
      // Fallback
    }
  };

  const handleConfirmGpsCheckIn = async () => {
    if (!selectedStopForCheckIn || isProcessingManual) return;
    setIsProcessingManual(true);
    try {
      const params = {
        tripStopId: selectedStopForCheckIn.id,
        latitude: checkInCoords?.latitude,
        longitude: checkInCoords?.longitude,
        accuracyMeters: checkInCoords?.accuracyMeters,
        idempotencyKey: `checkin:${selectedStopForCheckIn.id}`,
        deviceRecordedAt: new Date().toISOString(),
      };
      if (scope) {
        await queueVisitOperation(scope, params.idempotencyKey, trip.id, {
          kind: "check-in",
          params,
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

  const handleToggleLiveTracking = async () => {
    setIsTogglingTracking(true);
    try {
      if (liveTrackingState.isTracking) {
        await LiveTrackingManager.stopTracking(apiClient);
      } else {
        await LiveTrackingManager.startTracking(trip.id, apiClient);
      }
    } catch (err) {
      Alert.alert(
        "Live Tracking Error",
        err instanceof Error ? err.message : "Failed to toggle live tracking"
      );
    } finally {
      setIsTogglingTracking(false);
    }
  };

  useEffect(() =>
    GeofenceManager.subscribeToArrival((stop) => {
      if (activeVisitId || selectedStopForCheckIn) return;
      if (AppState.currentState !== "active") {
        if (scope)
          void showArrivalNotification({ scope, tripId: trip.id }).catch(() => {});
        return;
      }
      Alert.alert(
        "Nearby store",
        `You are near ${stop.storeName}. Would you like to check in?`,
        [
          { text: "Not Now", style: "cancel" },
          { text: "Check In", onPress: () => void handleOpenCheckInModal(stop) },
        ]
      );
    })
  );

  const handleManualCheckOut = async () => {
    if (
      !activeVisitId ||
      !notesReady ||
      savingNotes ||
      checkoutQueued ||
      isProcessingManual
    )
      return;
    setIsProcessingManual(true);
    try {
      const coords = await getCurrentDeviceCoords();
      const params = {
        visitId: activeVisitId,
        notes: visitNotes.trim(),
        idempotencyKey: `checkout:${activeVisitId}`,
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracyMeters: coords.accuracyMeters,
        deviceRecordedAt: new Date().toISOString(),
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

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      {/* Navigation Bar */}
      {(onBackToTrips || onSignOut) && (
        <View style={styles.navBar}>
          {onBackToTrips ? (
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.backBtn}
              onPress={onBackToTrips}
            >
              <Text style={styles.backBtnText}>← Change Trip</Text>
            </TouchableOpacity>
          ) : (
            <View />
          )}

          {onSignOut ? (
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.signOutBtn}
              onPress={onSignOut}
            >
              <Text style={styles.signOutBtnText}>Sign Out</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      )}

      {/* Stops List */}
      <FlatList
        data={trip.stops}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.stopsList}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={
          <>
            {/* Trip Header — Reference Dark Obsidian Hero Card */}
            <View style={styles.header}>
              <Text style={styles.headerEyebrow}>Active field route</Text>
              <Text style={styles.tripTitle}>{trip.title}</Text>
              <Text style={styles.tripMeta}>
                Status: <Text style={styles.tripStatus}>{trip.status.toUpperCase()}</Text>{" "}
                • {trip.stops.length} Planned Stops
              </Text>
            </View>

            {/* Live Tracking Bar */}
            {!usingCachedTrip && trip.status === "in_progress" && (
              <LiveTrackingBar
                trackingState={liveTrackingState}
                onToggleTracking={handleToggleLiveTracking}
                isLoading={isTogglingTracking}
              />
            )}

            {/* Geofence Status Banner */}
            {!usingCachedTrip && trip.status !== "completed" && (
              <GeofenceStatusBanner
                isMonitoring={isMonitoring}
                monitoredRegionsCount={monitoredCount}
                consentState={consentState}
                onOpenSettings={() => setModalVisible(true)}
                onRevokeConsent={handleRevokeConsent}
              />
            )}

            {usingCachedTrip && (
              <View accessibilityLiveRegion="polite">
                <Text>
                  Showing the last downloaded itinerary. Visit actions sync when the
                  server is reachable.
                </Text>
                {tripRefreshError && <Text>{tripRefreshError}</Text>}
                <VisitAction
                  title="Retry connection"
                  onPress={() => setTripRefreshAttempt((attempt) => attempt + 1)}
                />
              </View>
            )}
            {pending.length > 0 && (
              <View accessibilityLiveRegion="polite">
                <Text>
                  {pending.length} visit action(s) saved on this device and awaiting
                  server confirmation.
                </Text>
                {scope && failedOperation && (
                  <>
                    <Text accessibilityRole="alert">{failedOperation.failure}</Text>
                    <VisitAction
                      title="Retry sync"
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
              <Text accessibilityRole="alert">{visitLookupError}</Text>
            )}

            {/* Active Visit Bar */}
            {activeVisitId && (
              <View style={styles.activeVisitBar}>
                <Text style={styles.activeVisitText}>
                  {activeVisitId.startsWith("local:")
                    ? "Check-in saved locally"
                    : "Visit in progress"}
                </Text>
                <TextInput
                  accessibilityLabel="Visit notes"
                  placeholder="Visit notes"
                  value={notesReady ? visitNotes : ""}
                  editable={
                    notesReady && !savingNotes && !isProcessingManual && !checkoutQueued
                  }
                  onChangeText={(text) => {
                    setVisitNotes(text);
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
                    disabled={
                      !notesReady || savingNotes || isProcessingManual || checkoutQueued
                    }
                  />
                )}
                {noteSaveStatus ? (
                  <Text accessibilityLiveRegion="polite">{noteSaveStatus}</Text>
                ) : null}
                <TouchableOpacity
                  style={styles.manualCheckoutBtn}
                  onPress={handleManualCheckOut}
                  disabled={
                    !notesReady || savingNotes || isProcessingManual || checkoutQueued
                  }
                >
                  <Text style={styles.manualBtnText}>
                    {isProcessingManual ? "Checking Out…" : "Manual Check-out"}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            <TripMap stops={trip.stops} />
            {activeVisitId && (
              <VisitChecklist
                key={activeVisitId}
                client={apiClient}
                visitId={activeVisitId}
                tripId={trip.id}
                userId={currentUserId}
              />
            )}
          </>
        }
        renderItem={({ item, index }) => {
          const hasCoords = item.latitude !== null && item.longitude !== null;
          return (
            <View style={styles.stopCard}>
              <View style={styles.stopHeader}>
                <View style={styles.stopSequence}>
                  <Text style={styles.sequenceText}>{index + 1}</Text>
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
                  {item.status}
                </Text>
              </View>

              <View style={styles.stopFooter}>
                <Text style={styles.coordMeta}>
                  {hasCoords
                    ? "Store coordinates available"
                    : "Store coordinates unavailable"}
                </Text>

                {hasCoords && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={styles.manualCheckInBtn}
                    onPress={() => {
                      const url = `https://www.google.com/maps/dir/?api=1&destination=${item.latitude},${item.longitude}`;
                      void Linking.openURL(url).catch(() =>
                        Alert.alert("Directions unavailable")
                      );
                    }}
                  >
                    <Text style={styles.manualBtnText}>Directions</Text>
                  </TouchableOpacity>
                )}

                {trip.status !== "completed" &&
                  item.status === "planned" &&
                  !activeVisitId &&
                  pending.length === 0 && (
                    <TouchableOpacity
                      style={styles.manualCheckInBtn}
                      onPress={() => handleOpenCheckInModal(item)}
                      disabled={isProcessingManual || isLoadingVisit}
                    >
                      <Text style={styles.manualBtnText}>Check-in (GPS)</Text>
                    </TouchableOpacity>
                  )}
              </View>
            </View>
          );
        }}
      />

      {/* GPS Check-In Modal */}
      <CheckInModal
        visible={Boolean(selectedStopForCheckIn)}
        stop={selectedStopForCheckIn}
        currentCoords={checkInCoords}
        distanceMeters={distanceToStore}
        isSubmitting={isProcessingManual}
        onConfirm={handleConfirmGpsCheckIn}
        onCancel={() => setSelectedStopForCheckIn(null)}
        onRetryGps={handleRefreshGpsReading}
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

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: MOBILE_THEME.colors.canvasBg,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 16,
  },
  navBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  backBtn: {
    minHeight: 48,
    justifyContent: "center",
    paddingVertical: 7,
    paddingHorizontal: 14,
    backgroundColor: MOBILE_THEME.colors.electricBlueSoft,
    borderRadius: MOBILE_THEME.radii.pill,
  },
  backBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: MOBILE_THEME.colors.electricBlue,
  },
  signOutBtn: {
    minHeight: 48,
    justifyContent: "center",
    paddingVertical: 7,
    paddingHorizontal: 14,
    backgroundColor: MOBILE_THEME.colors.surfaceCard,
    borderWidth: 1,
    borderColor: MOBILE_THEME.colors.borderSubtle,
    borderRadius: MOBILE_THEME.radii.pill,
  },
  signOutBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: MOBILE_THEME.colors.textPrimary,
  },
  header: {
    backgroundColor: MOBILE_THEME.colors.obsidianHero,
    borderRadius: 24,
    padding: 20,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  headerEyebrow: {
    fontSize: 10,
    fontWeight: "700",
    color: MOBILE_THEME.colors.periwinkle,
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  tripTitle: {
    fontSize: 23,
    fontWeight: "800",
    letterSpacing: -0.5,
    color: "#FFFFFF",
  },
  tripMeta: {
    fontSize: 12,
    color: "rgba(255,255,255,0.7)",
    marginTop: 3,
  },
  tripStatus: {
    fontWeight: "700",
    color: MOBILE_THEME.colors.periwinkle,
  },
  notesInput: {
    width: "100%",
    minHeight: 80,
    padding: 12,
    color: MOBILE_THEME.colors.textPrimary,
    backgroundColor: MOBILE_THEME.colors.surfaceCard,
    borderWidth: 1,
    borderColor: MOBILE_THEME.colors.borderStrong,
    borderRadius: MOBILE_THEME.radii.input,
    textAlignVertical: "top",
  },
  activeVisitBar: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: MOBILE_THEME.colors.emeraldSoft,
    borderColor: "#a7f3d0",
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
    marginVertical: 6,
  },
  activeVisitText: {
    fontSize: 13,
    fontWeight: "700",
    color: MOBILE_THEME.colors.emeraldText,
  },
  manualCheckoutBtn: {
    minHeight: 48,
    justifyContent: "center",
    backgroundColor: MOBILE_THEME.colors.emeraldLive,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: MOBILE_THEME.radii.pill,
  },
  stopsList: {
    paddingVertical: 8,
  },
  stopCard: {
    backgroundColor: MOBILE_THEME.colors.surfaceCard,
    borderRadius: 20,
    padding: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: MOBILE_THEME.colors.borderSubtle,
    shadowColor: "#10291F",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.045,
    shadowRadius: 10,
    elevation: 2,
  },
  stopHeader: {
    flexDirection: "row",
    alignItems: "center",
  },
  stopSequence: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: MOBILE_THEME.colors.electricBlue,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 10,
  },
  sequenceText: {
    color: "#ffffff",
    fontWeight: "800",
    fontSize: 12,
  },
  stopInfo: {
    flex: 1,
  },
  storeName: {
    fontSize: 14,
    fontWeight: "700",
    color: MOBILE_THEME.colors.textPrimary,
  },
  storeAddress: {
    fontSize: 11.5,
    color: MOBILE_THEME.colors.textSecondary,
    marginTop: 1,
  },
  stopStatusBadge: {
    fontSize: 10,
    fontWeight: "700",
    textTransform: "uppercase",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: MOBILE_THEME.radii.pill,
  },
  badgeVisited: {
    backgroundColor: MOBILE_THEME.colors.emeraldSoft,
    color: MOBILE_THEME.colors.emeraldText,
  },
  badgePlanned: {
    backgroundColor: MOBILE_THEME.colors.canvasBg,
    color: MOBILE_THEME.colors.textSecondary,
  },
  stopFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: MOBILE_THEME.colors.borderSubtle,
  },
  coordMeta: {
    fontSize: 11,
    color: MOBILE_THEME.colors.textSecondary,
  },
  manualCheckInBtn: {
    minHeight: 48,
    justifyContent: "center",
    backgroundColor: MOBILE_THEME.colors.electricBlue,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 14,
  },
  manualBtnText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "700",
  },
});
