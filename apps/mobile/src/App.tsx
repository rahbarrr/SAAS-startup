import { WorkspaceHeader } from "./components/WorkspaceHeader";
import { JoinWorkspace } from "./components/JoinWorkspace";
import { ActionRow } from "./components/ActionRow";
import { useNavigationContainerRef } from "@react-navigation/native";
import type { DirectoryRoutes } from "./screens/WorkspaceDirectory";
import { setWorkspacePush, watchWorkspacePushToken } from "./services/workspacePush";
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
  Linking,
  Modal,
  ScrollView,
  Pressable,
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
import { roleLabels, WorkspaceDrawer } from "./components/WorkspaceDrawer";
import { canOpenWorkspaceTab, workspaceLink } from "./services/workspaceNavigation";
import { NativeIcon } from "./components/NativeIcon";
import { WorkspaceDirectory } from "./screens/WorkspaceDirectory";
import {
  clearStoreDirectory,
  createDirectoryScope,
} from "./services/storeDirectoryCache";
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
  subscribeToVisitOutbox,
  syncVisitOperations,
  tripSubmissionOperationId,
} from "./services/visitOutbox";
import { clearPendingEvidence } from "./services/pendingEvidence";
import { EventQueueManager } from "./services/eventQueue";
import { ActiveTripScreen, type ActiveTripScreenProps } from "./screens/ActiveTripScreen";
import { WorkspaceSettingsScreen } from "./screens/WorkspaceSettingsScreen";
import { BriefingScreen } from "./screens/BriefingScreen";
import { AuditScreen } from "./screens/AuditScreen";
import { SignInScreen } from "./screens/SignInScreen";
import { TripSelectorScreen } from "./screens/TripSelectorScreen";
import { FieldTrackMobileApiClient, MobileConnectionError } from "./services/api";
import { MobileAuthService } from "./services/auth";
import { GeofenceManager } from "./services/geofencing";
import * as SecureStore from "expo-secure-store";
import { ThemeSettings, type ThemePreference, createThemedStyles } from "./theme";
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
  const directoryNavigation = useNavigationContainerRef<DirectoryRoutes>();
  const [pendingWorkspaceLink, setPendingWorkspaceLink] = useState<WorkspaceTab>();
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [switchingWorkspace, setSwitchingWorkspace] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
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
        const [, , stored] = await Promise.all([
          LiveTrackingManager.stopTracking().catch(() => {}),
          GeofenceManager.stopGeofencing().catch(() => {}),
          MobileAuthService.getSavedSession(),
        ]);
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
  const directoryScope = React.useMemo(
    () =>
      baseUrl && orgId && userId ? createDirectoryScope(baseUrl, orgId, userId) : null,
    [baseUrl, orgId, userId]
  );
  const workspaceScope = JSON.stringify([baseUrl, orgId, userId]);
  const notificationTripId =
    notificationTrip?.scope === workspaceScope ? notificationTrip.tripId : undefined;

  const notificationResponse = useLastNotificationResponse();
  useEffect(() => {
    if (isRestoringSession || !session) return;
    return watchWorkspacePushToken(session);
  }, [isRestoringSession, session]);

  useEffect(() => {
    if (isRestoringSession || !notificationResponse) return;
    const data = notificationResponse.notification.request.content.data;
    if (data?.kind === "fieldtrack-sync") {
      clearLastNotificationResponse();
      if (
        notificationResponse.actionIdentifier === DEFAULT_ACTION_IDENTIFIER &&
        orgId && userId && data.scope === workspaceScope
      ) {
        setPendingWorkspaceLink("Sync");
      }
      return;
    }
    if (data?.kind === "fieldtrack-workspace") {
      clearLastNotificationResponse();
      if (
        notificationResponse.actionIdentifier === DEFAULT_ACTION_IDENTIFIER &&
        orgId &&
        userId
      ) {
        setTab("Notifications");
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
      if (state.isConnected) {
        sync();
        void LiveTrackingManager.retryPendingStop();
      }
    });
    const stopAfterSubmission = subscribeToVisitOutbox((tripId, operationId) => {
      if (tripId && operationId === tripSubmissionOperationId(tripId) &&
        LiveTrackingManager.getState().activeTripId === tripId) {
        void LiveTrackingManager.stopTracking(client, "Trip submitted").catch(() => undefined);
      }
    });
    const timer = setInterval(sync, 5_000);
    sync();
    return () => {
      stopAfterSubmission();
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
          if (directoryScope) await clearStoreDirectory(directoryScope).catch(() => {});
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
  }, [authToken, directoryScope]);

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
    // A workspace change requires a new notification opt-in.
    if (session) await setWorkspacePush(session, false);
    await pauseCurrentWorkspace();
    if (directoryScope) await clearStoreDirectory(directoryScope).catch(() => {});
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
    void GeofenceManager.stopGeofencing().catch(() => {});
    void LiveTrackingManager.stopTracking(undefined, "Trip unavailable");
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
      setDrawerOpen(false);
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
  const screen = canOpenWorkspaceTab(role, tab) ? tab : "Home";
  const { width } = useWindowDimensions();
  const rail = width >= 720;
  const showNavigation = Boolean(activeMembership) && !isRestoringSession;

  useEffect(() => {
    let alive = true;
    let receivedRuntimeLink = false;
    const subscription = Linking.addEventListener("url", ({ url }) => {
      const next = workspaceLink(url);
      if (!next) return;
      receivedRuntimeLink = true;
      setPendingWorkspaceLink(next);
    });
    void Linking.getInitialURL()
      .then((url) => {
        if (!alive || receivedRuntimeLink || !url) return;
        const next = workspaceLink(url);
        if (next) setPendingWorkspaceLink(next);
      })
      .catch(() => {});
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!pendingWorkspaceLink || !role || isRestoringSession) return;
    setPendingWorkspaceLink(undefined);
    if (canOpenWorkspaceTab(role, pendingWorkspaceLink)) {
      selectWorkspaceTab(pendingWorkspaceLink);
    }
  }, [isRestoringSession, pendingWorkspaceLink, role, selectWorkspaceTab]);

  useEffect(() => {
    if (!session || screen === "Home" || screen === "Trips" || screen === "Approvals")
      return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      if (
        (screen === "Stores" || screen === "Team") &&
        directoryNavigation.isReady() &&
        directoryNavigation.canGoBack()
      ) {
        directoryNavigation.goBack();
        return true;
      }
      setTab(
        screen === "Activity" || screen === "Audit" || screen === "Workspace settings"
          ? "Profile"
          : screen === "Check In" && selectedTrip
            ? "Trips"
            : "Home"
      );
      return true;
    });
    return () => listener.remove();
  }, [directoryNavigation, screen, selectedTrip, session]);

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
    if (directoryScope) await clearStoreDirectory(directoryScope).catch(() => {});
    await GeofenceManager.stopGeofencing();
    await LiveTrackingManager.stopTracking(selectedApiClient ?? undefined, "Signed out");
    await EventQueueManager.clearQueue();
    await clearVisitDrafts();
    clearPendingEvidence();
    await MobileAuthService.clearSession();
    setSelectedTrip(null);
    setSelectedApiClient(null);
    setDrawerOpen(false);
    setPendingWorkspaceLink(undefined);
    setSession(null);
  };

  function renderScreen(screen: WorkspaceTab) {
    return selectedTrip && selectedApiClient && (screen === "Check In" || !session) ? (
          <ActiveTripScreen
            key={selectedTrip.id}
            trip={selectedTrip}
            apiClient={selectedApiClient}
            currentUserId={session?.user.id}
            employeeWorkspace={role === "field_employee"}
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
            cacheScope={directoryScope}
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
        ) : session && directoryScope && (screen === "Stores" || screen === "Team") ? (
          <WorkspaceDirectory
            navigationRef={directoryNavigation}
            key={`${workspaceScope}:${screen}`}
            session={session}
            scope={directoryScope}
            openTrip={(tripId) => {
              setNotificationTrip({ scope: workspaceScope, tripId });
              setTab("Trips");
            }}
            onSelectTrip={role === "field_employee" ? handleSelectTrip : undefined}
            screen={screen}
            canManage={role === "admin" || role === "manager"}
            canManageMembers={role === "admin"}
          />
        ) : session && directoryScope && role === "admin" && screen === "Briefing" ? (
          <BriefingScreen key={workspaceScope} session={session} scope={directoryScope} onBack={handleBackToHome} />
        ) : session && directoryScope && role === "admin" && screen === "Audit" ? (
          <AuditScreen key={workspaceScope} session={session} scope={directoryScope} onBack={() => setTab("Profile")} />
        ) : session && directoryScope && role === "admin" && screen === "Workspace settings" && activeMembership ? (
          <WorkspaceSettingsScreen key={workspaceScope} session={session} scope={directoryScope}
            organization={activeMembership.organization}
            onBack={() => setTab("Profile")}
            onStores={() => selectWorkspaceTab("Stores")}
            onAudit={() => selectWorkspaceTab("Audit")} />
        ) : session &&
          screen !== "Workspace settings" &&
          screen !== "Briefing" &&
          screen !== "Audit" &&
          screen !== "Trips" &&
          screen !== "Approvals" &&
          screen !== "Stores" &&
          screen !== "Team" ? (
          <WorkspaceOverview
            key={JSON.stringify([
              session.baseUrl,
              session.activeOrgId,
              session.user.id,
              screen,
            ])}
            cacheScope={directoryScope}
            tab={screen}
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
            onSwitchWorkspace={() => setWorkspaceOpen(true)}
            onSync={() => selectWorkspaceTab("Sync")}
            onResumeTrip={(stopId) => {
              setCheckInStopId(stopId);
              setTab("Check In");
            }}
            onNotifications={() => selectWorkspaceTab("Notifications")}
            onReports={() => selectWorkspaceTab("Reports")}
            onTeam={() => selectWorkspaceTab("Team")}
            onAudit={() => selectWorkspaceTab("Audit")}
            onWorkspaceSettings={() => selectWorkspaceTab("Workspace settings")}
          />
        ) : (
          <SignInScreen onSignedIn={handleSignedIn} />
        );
  }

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
        {showNavigation && activeMembership && (
          <>
            <View style={styles.topBar}>
              <Pressable
                style={styles.menuButton}
                accessibilityRole="button"
                accessibilityLabel="Open navigation menu"
                android_ripple={{ color: theme.colors.primarySoft, borderless: true }}
                onPress={() => setDrawerOpen(true)}
              >
                <NativeIcon name="menu" color="#FFFFFF" />
              </Pressable>
              <Pressable style={styles.workspaceSelector} accessibilityRole="button" accessibilityLabel="Switch workspace" onPress={() => setWorkspaceOpen(true)}>
                <Text numberOfLines={1} style={styles.workspaceName}>
                  {activeMembership.organization.name}
                </Text>
              </Pressable>
              <Pressable
                style={styles.menuButton}
                accessibilityRole="button"
                accessibilityLabel="Open notifications"
                android_ripple={{ color: theme.colors.primarySoft, borderless: true }}
                onPress={() => selectWorkspaceTab("Notifications")}
              >
                <NativeIcon name="bell" color="#FFFFFF" />
              </Pressable>
            </View>
            <WorkspaceDrawer
              open={drawerOpen}
              role={activeMembership.role}
              selected={screen}
              workspace={activeMembership.organization.name}
              close={() => setDrawerOpen(false)}
              select={selectWorkspaceTab}
            />
          </>
        )}
        {workspaceOpen && session && (
          <Modal animationType="none" onRequestClose={() => { if (!switchingWorkspace) setWorkspaceOpen(false); }}>
            <SafeAreaView style={styles.safeArea}>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.workspaceList}>
                <WorkspaceHeader title="Select workspace" onBack={switchingWorkspace ? undefined : () => setWorkspaceOpen(false)} backLabel="Back to workspace" />
                {session.organizations.filter(({ status, organization }) => status === "active" && organization.status !== "suspended").map(({ organization, role }) => (
                  <ActionRow key={organization.id}
                    icon="workspace"
                    title={organization.name}
                    detail={roleLabels[role] + (organization.id === orgId ? " · Current" : "")}
                    selected={organization.id === orgId}
                    disabled={switchingWorkspace}
                    onPress={() => {
                      setSwitchingWorkspace(true);
                      void handleSelectOrganization(organization.id)
                        .then(() => {
                          setWorkspaceOpen(false);
                          setTab("Home");
                        })
                        .catch(() => Alert.alert("Could not switch workspace"))
                        .finally(() => setSwitchingWorkspace(false));
                    }}
                  />
                ))}
                <JoinWorkspace
                  session={session}
                  busy={switchingWorkspace}
                  setBusy={setSwitchingWorkspace}
                  onJoined={setSession}
                />
              </ScrollView>
            </SafeAreaView>
          </Modal>
        )}
        {renderScreen(screen)}
      </View>
      {!rail && navigation}
    </View>
  );
}

export function App(props: FieldTrackMobileAppProps) {
  const [preference, setPreference] = useState<ThemePreference>("system");
  const selected = React.useRef(false);
  const writes = React.useRef(Promise.resolve());
  useEffect(() => {
    let mounted = true;
    void SecureStore.getItemAsync("fieldtrack_theme")
      .then((saved) => {
        if (mounted && !selected.current && (saved === "light" || saved === "dark"))
          setPreference(saved);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);
  const select = React.useCallback((value: ThemePreference) => {
    selected.current = true;
    setPreference(value);
    writes.current = writes.current
      .then(() => SecureStore.setItemAsync("fieldtrack_theme", value))
      .catch(() =>
        Alert.alert(
          "Could not save appearance",
          "Your selection applies for this session."
        )
      );
  }, []);
  const settings = React.useMemo(() => ({ preference, select }), [preference, select]);
  return (
    <ThemeSettings.Provider value={settings}>
      <ThemedApp {...props} />
    </ThemeSettings.Provider>
  );
}
function ThemedApp(props: FieldTrackMobileAppProps) {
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
    topBar: {
      minHeight: 48,
      backgroundColor: "#082F3C",
      flexDirection: "row",
      alignItems: "center",
      borderBottomColor: theme.colors.borderSubtle,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    menuButton: {
      minHeight: 48,
      minWidth: 48,
      alignItems: "center",
      justifyContent: "center",
    },
    workspaceList: { padding: 16, gap: 8 },
    workspaceSelector: { flex: 1, minHeight: 48, justifyContent: "center" },
    workspaceName: {
      color: "#FFFFFF",
      fontWeight: "600",
      fontSize: 15,
    },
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
