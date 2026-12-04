import { setWorkspacePush } from "./services/workspacePush";
import { DeviceLock } from "./components/DeviceLock";
import {
  clearLastNotificationResponse,
  DEFAULT_ACTION_IDENTIFIER,
  useLastNotificationResponse,
} from "expo-notifications";
import { matchesArrivalReminder } from "./services/arrivalNotifications";
import NetInfo from "@react-native-community/netinfo";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  StatusBar,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import {
  SafeAreaProvider,
  SafeAreaView,
  initialWindowMetrics,
} from "react-native-safe-area-context";
import "./services/geofencing";
import { WorkspaceTabs, type WorkspaceTab } from "./components/WorkspaceTabs";
import { WorkspaceOverview } from "./screens/WorkspaceOverview";
import { LiveTrackingManager } from "./services/liveTracking";
import {
  clearVisitDrafts,
  loadTripSnapshot,
  saveTripSnapshot,
} from "./services/visitDrafts";
import {
  outboxScope,
  pauseVisitSync,
  resumeVisitSync,
  syncVisitOperations,
} from "./services/visitOutbox";
import { clearPendingEvidence } from "./services/pendingEvidence";
import { EventQueueManager } from "./services/eventQueue";
import { ActiveTripScreen, type ActiveTripScreenProps } from "./screens/ActiveTripScreen";
import { SignInScreen } from "./screens/SignInScreen";
import { TripSelectorScreen } from "./screens/TripSelectorScreen";
import { FieldTrackMobileApiClient, MobileConnectionError } from "./services/api";
import { MobileAuthService } from "./services/auth";
import { GeofenceManager } from "./services/geofencing";
import { createThemedStyles } from "./theme";
import type { MobileAuthSession, MobileTrip } from "./types";

export interface FieldTrackMobileAppProps {
  activeTrip?: ActiveTripScreenProps["trip"] | null;
  apiClient?: ActiveTripScreenProps["apiClient"] | null;
}

function WorkspaceApp({
  activeTrip = null,
  apiClient = null,
}: FieldTrackMobileAppProps): React.JSX.Element {
  const { styles, theme } = useStyles();
  const [usingCachedTrip, setUsingCachedTrip] = useState(false);
  const [notificationTrip, setNotificationTrip] = useState<{
    scope: string;
    tripId: string;
  } | null>(null);
  const [inboxRequest, setInboxRequest] = useState<string | null>(null);
  const [checkInStopId, setCheckInStopId] = useState<string>();
  const [tab, setTab] = useState<WorkspaceTab>("Home");
  const [session, setSession] = useState<MobileAuthSession | null>(null);
  const [selectedTrip, setSelectedTrip] = useState<MobileTrip | null>(activeTrip);
  const [selectedApiClient, setSelectedApiClient] =
    useState<FieldTrackMobileApiClient | null>(apiClient);
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(
    !(activeTrip && apiClient)
  );

  useEffect(() => {
    if (activeTrip && apiClient) {
      setSelectedTrip(activeTrip);
      setSelectedApiClient(apiClient);
      setIsRestoringSession(false);
      return;
    }

    let mounted = true;
    async function restore() {
      try {
        await LiveTrackingManager.stopTracking();
        await GeofenceManager.stopGeofencing();
        const stored = await MobileAuthService.getSavedSession();
        const saved = stored
          ? await MobileAuthService.refreshSessionIfNeeded().catch(() => stored)
          : null;
        if (!mounted) return;
        if (saved) {
          let activeSession = saved;
          if (activeSession.organizations.length === 0) {
            try {
              const refreshed =
                await MobileAuthService.refreshOrganizations(activeSession);
              if (refreshed) {
                activeSession = refreshed;
              }
            } catch {
              // Keep saved session if offline during cold boot
            }
          }
          if (!mounted) return;
          setSession(activeSession);
          if (activeSession.activeOrgId && activeSession.activeTripId) {
            const scope = JSON.stringify([
              activeSession.baseUrl,
              activeSession.activeOrgId,
              activeSession.user.id,
            ]);
            const client = new FieldTrackMobileApiClient({
              baseUrl: activeSession.baseUrl,
              authToken: activeSession.accessToken,
              orgId: activeSession.activeOrgId,
            });
            try {
              const restoredTrip = await client.getExecutableTrip(
                activeSession.activeTripId
              );
              void saveTripSnapshot(scope, restoredTrip).catch(() => {});
              if (mounted) {
                setTab("Check In");
                setSelectedTrip(restoredTrip);
                setSelectedApiClient(client);
              }
            } catch (cause) {
              const cached =
                cause instanceof MobileConnectionError
                  ? await loadTripSnapshot(scope, activeSession.activeTripId).catch(
                      () => null
                    )
                  : null;
              if (cached && mounted) {
                setUsingCachedTrip(true);
                setTab("Check In");
                setSelectedTrip(cached);
                setSelectedApiClient(client);
                return;
              }
              if (cause instanceof MobileConnectionError) return;
              await MobileAuthService.updateActiveSelection({
                activeTripId: null,
              });
            }
          }
        }
      } finally {
        if (mounted) {
          setIsRestoringSession(false);
        }
      }
    }

    restore();
    return () => {
      mounted = false;
    };
  }, [activeTrip, apiClient]);

  const orgId = session?.activeOrgId;
  const baseUrl = session?.baseUrl;
  const authToken = session?.accessToken;
  const userId = session?.user.id;
  const workspaceScope = JSON.stringify([baseUrl, orgId, userId]);
  const notificationTripId =
    notificationTrip?.scope === workspaceScope ? notificationTrip.tripId : undefined;

  const notificationResponse = useLastNotificationResponse();
  useEffect(() => {
    if (isRestoringSession || !notificationResponse) return;
    const data = notificationResponse.notification.request.content.data;
    if (data?.kind === "fieldtrack-workspace") {
      clearLastNotificationResponse();
      if (
        notificationResponse.actionIdentifier === DEFAULT_ACTION_IDENTIFIER &&
        orgId &&
        userId
      ) {
        setInboxRequest(notificationResponse.notification.request.identifier);
        setTab("Home");
      }
      return;
    }
    if (data?.kind !== "fieldtrack-arrival") return;
    clearLastNotificationResponse();
    if (
      notificationResponse.actionIdentifier === DEFAULT_ACTION_IDENTIFIER &&
      orgId &&
      userId &&
      selectedTrip?.orgId === orgId &&
      selectedTrip.ownerUserId === userId &&
      (selectedTrip.status === "approved" || selectedTrip.status === "in_progress") &&
      selectedApiClient &&
      matchesArrivalReminder(data, { scope: workspaceScope, tripId: selectedTrip.id })
    ) {
      setTab("Check In");
    }
  }, [
    isRestoringSession,
    notificationResponse,
    orgId,
    selectedApiClient,
    selectedTrip,
    userId,
    workspaceScope,
  ]);

  useEffect(() => {
    if (!orgId || !baseUrl || !authToken || !userId) return;
    const client = new FieldTrackMobileApiClient({ orgId, baseUrl, authToken });
    const scope = outboxScope(client, userId);
    resumeVisitSync(scope);
    const sync = () => {
      if (AppState.currentState === "active")
        void syncVisitOperations(scope, client).catch(() => {});
    };
    const subscription = AppState.addEventListener("change", sync);
    const removeNetworkListener = NetInfo.addEventListener((state) => {
      if (state.isConnected) sync();
    });
    const timer = setInterval(sync, 5_000);
    sync();
    return () => {
      removeNetworkListener();
      clearInterval(timer);
      subscription.remove();
      void pauseVisitSync(scope);
    };
  }, [orgId, baseUrl, authToken, userId]);

  useEffect(() => {
    if (!authToken) return;
    let mounted = true;
    async function refresh() {
      if (AppState.currentState !== "active") return;
      try {
        const updated = await MobileAuthService.refreshSessionIfNeeded();
        if (!mounted || updated?.accessToken === authToken) return;
        if (!updated) {
          await GeofenceManager.stopGeofencing();
          await LiveTrackingManager.stopTracking();
          if (!mounted) return;
          setSelectedTrip(null);
          setSelectedApiClient(null);
        } else {
          setSelectedApiClient((client) =>
            client
              ? new FieldTrackMobileApiClient({
                  baseUrl: updated.baseUrl,
                  authToken: updated.accessToken,
                  orgId: client.getOrgId(),
                })
              : null
          );
        }
        setSession(updated);
      } catch {
        // The existing session remains available for cached work while offline.
      }
    }
    const subscription = AppState.addEventListener("change", () => {
      void refresh();
    });
    const timer = setInterval(() => {
      void refresh();
    }, 30_000);
    return () => {
      mounted = false;
      subscription.remove();
      clearInterval(timer);
    };
  }, [authToken]);

  const pauseCurrentWorkspace = async () => {
    if (orgId && baseUrl && userId)
      await pauseVisitSync(JSON.stringify([baseUrl, orgId, userId]));
  };

  const handleSignedIn = (newSession: MobileAuthSession) => {
    setTab("Home");
    setNotificationTrip(null);
    setSession(newSession);
    setSelectedTrip(null);
    setSelectedApiClient(null);
  };

  const handleSelectOrganization = async (orgId: string) => {
    if (orgId === session?.activeOrgId) return;
    // Revoke the old workspace before switching; the new workspace requires opt-in.
    if (session) await setWorkspacePush(session, false);
    await pauseCurrentWorkspace();
    await GeofenceManager.stopGeofencing();
    await LiveTrackingManager.stopTracking(
      selectedApiClient ?? undefined,
      "Workspace changed"
    );
    setSelectedTrip(null);
    setSelectedApiClient(null);
    const updated = await MobileAuthService.updateActiveSelection({
      activeOrgId: orgId,
      activeTripId: null,
    });
    if (updated) {
      setSession(updated);
    } else if (session) {
      setSession({ ...session, activeOrgId: orgId, activeTripId: null });
    }
  };

  const handleSelectTrip = async (
    trip: MobileTrip,
    client: FieldTrackMobileApiClient,
    stopId?: string
  ) => {
    if (selectedTrip && selectedTrip.id !== trip.id) {
      await GeofenceManager.stopGeofencing();
      await LiveTrackingManager.stopTracking(
        selectedApiClient ?? undefined,
        "Trip changed"
      );
    }
    setUsingCachedTrip(false);
    if (session) {
      const scope = JSON.stringify([session.baseUrl, client.getOrgId(), session.user.id]);
      void saveTripSnapshot(scope, trip).catch(() => {});
    }
    setCheckInStopId(stopId);
    setTab("Check In");
    setSelectedTrip(trip);
    setSelectedApiClient(client);
    const updated = await MobileAuthService.updateActiveSelection({
      activeTripId: trip.id,
    });
    if (updated) {
      setSession(updated);
    }
  };

  const handleTripUpdated = React.useCallback(
    (trip: MobileTrip) => {
      setSelectedTrip(trip);
      setUsingCachedTrip(false);
      if (baseUrl && userId) {
        void saveTripSnapshot(JSON.stringify([baseUrl, trip.orgId, userId]), trip).catch(
          () => {}
        );
      }
    },
    [baseUrl, userId]
  );

  const handleTripUnavailable = React.useCallback(() => {
    setUsingCachedTrip(false);
    setSelectedTrip(null);
    setSelectedApiClient(null);
    setTab("Trips");
    void MobileAuthService.updateActiveSelection({ activeTripId: null }).catch(() => {});
    Alert.alert(
      "Trip unavailable",
      "This trip is no longer available to open. Check your trip list."
    );
  }, []);

  const clearCheckInRequest = React.useCallback(() => setCheckInStopId(undefined), []);
  const handleBackToTrips = React.useCallback(() => setTab("Trips"), []);
  const handleBackToHome = React.useCallback(() => setTab("Home"), []);
  const selectWorkspaceTab = React.useCallback(
    (next: WorkspaceTab) => {
      if (next !== "Trips") setNotificationTrip(null);
      setInboxRequest(null);
      clearCheckInRequest();
      setTab(next);
    },
    [clearCheckInRequest]
  );
  const activeMembership = session?.organizations.find(
    ({ organization, status }) =>
      organization.id === orgId &&
      status === "active" &&
      organization.status !== "suspended"
  );
  const role = activeMembership?.role;
  const canReview = role === "manager" || role === "admin";
  const screen = tab === "Approvals" && !canReview ? "Home" : tab;
  const { width } = useWindowDimensions();
  const rail = width >= 720;
  const showNavigation = Boolean(activeMembership) && !isRestoringSession;

  useEffect(() => {
    if (!session || screen === "Home" || screen === "Trips" || screen === "Approvals")
      return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      setTab(
        screen === "Activity"
          ? "Profile"
          : screen === "Check In" && selectedTrip
            ? "Trips"
            : "Home"
      );
      return true;
    });
    return () => listener.remove();
  }, [screen, selectedTrip, session]);

  const handleSignOut = () =>
    Alert.alert(
      "Sign out?",
      "Signing out clears work saved on this device, including unsynced visit actions.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Sign out",
          style: "destructive",
          onPress: () => {
            void signOut().catch(() =>
              Alert.alert(
                "Could not sign out",
                "Try again to clear data stored on this device."
              )
            );
          },
        },
      ]
    );

  const signOut = async () => {
    // Offline sign-out must still clear local account data. Push banners contain no workspace details.
    if (session) await setWorkspacePush(session, false).catch(() => undefined);
    await pauseCurrentWorkspace();
    await GeofenceManager.stopGeofencing();
    await LiveTrackingManager.stopTracking(selectedApiClient ?? undefined, "Signed out");
    await EventQueueManager.clearQueue();
    await clearVisitDrafts();
    clearPendingEvidence();
    await MobileAuthService.clearSession();
    setSelectedTrip(null);
    setSelectedApiClient(null);
    setInboxRequest(null);
    setSession(null);
  };

  const navigation = showNavigation && (
    <WorkspaceTabs
      role={role}
      rail={rail}
      selected={screen}
      onSelect={selectWorkspaceTab}
    />
  );

  return (
    <View style={[styles.workspace, rail && showNavigation && styles.workspaceRail]}>
      {rail && navigation}
      <View style={styles.workspace}>
        {selectedTrip && selectedApiClient && (screen === "Check In" || !session) ? (
          <ActiveTripScreen
            key={selectedTrip.id}
            trip={selectedTrip}
            apiClient={selectedApiClient}
            currentUserId={session?.user.id}
            usingCachedTrip={usingCachedTrip}
            checkInStopId={checkInStopId}
            onCheckInRequestHandled={clearCheckInRequest}
            onBackToTrips={session ? handleBackToTrips : undefined}
            onTripUnavailable={session ? handleTripUnavailable : undefined}
            onTripUpdated={handleTripUpdated}
          />
        ) : isRestoringSession ? (
          <View style={styles.loadingState}>
            <ActivityIndicator size="large" color={theme.colors.primary} />
            <Text style={styles.loadingText}>Initializing FieldTrack Mobile…</Text>
          </View>
        ) : session &&
          (screen === "Trips" || screen === "Approvals" || !session.activeOrgId) ? (
          <TripSelectorScreen
            key={JSON.stringify([
              session.baseUrl,
              session.activeOrgId,
              session.user.id,
              screen,
            ])}
            approvalQueue={screen === "Approvals"}
            onBack={session.activeOrgId ? handleBackToHome : undefined}
            session={session}
            notificationTripId={notificationTripId}
            onNotificationTripClosed={() => setNotificationTrip(null)}
            onSessionUpdated={setSession}
            onSelectOrganization={handleSelectOrganization}
            onSelectTrip={handleSelectTrip}
            onSignOut={handleSignOut}
          />
        ) : session && screen !== "Trips" && screen !== "Approvals" ? (
          <WorkspaceOverview
            key={JSON.stringify([
              session.baseUrl,
              session.activeOrgId,
              session.user.id,
              screen,
              inboxRequest,
            ])}
            tab={screen}
            inboxFirst={screen === "Home" && inboxRequest !== null}
            session={session}
            trip={selectedTrip}
            onSelectTrip={handleSelectTrip}
            onTrips={() => setTab("Trips")}
            onApprovals={() => setTab("Approvals")}
            onActivity={() => setTab("Activity")}
            onNotificationTrip={(tripId) => {
              setNotificationTrip({ scope: workspaceScope, tripId });
              setTab("Trips");
            }}
            onSignOut={handleSignOut}
            onResumeTrip={(stopId) => {
              setCheckInStopId(stopId);
              setTab("Check In");
            }}
            onNotifications={() => {
              setTab("Home");
              setInboxRequest(String(Date.now()));
            }}
          />
        ) : (
          <SignInScreen onSignedIn={handleSignedIn} />
        )}
      </View>
      {!rail && navigation}
    </View>
  );
}

export function App(props: FieldTrackMobileAppProps) {
  const { styles, theme } = useStyles();
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <SafeAreaView style={styles.safeArea}>
        <StatusBar barStyle={theme.dark ? "light-content" : "dark-content"} />
        <DeviceLock>
          <WorkspaceApp {...props} />
        </DeviceLock>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
export default App;

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    workspace: { flex: 1 },
    workspaceRail: { flexDirection: "row" },
    safeArea: {
      flex: 1,
      backgroundColor: theme.colors.canvasBg,
    },
    loadingState: {
      flex: 1,
      justifyContent: "center",
      alignItems: "center",
      padding: 24,
    },
    loadingText: {
      fontSize: 13,
      color: theme.colors.textSecondary,
      marginTop: 10,
      fontWeight: "600",
    },
  })
);
