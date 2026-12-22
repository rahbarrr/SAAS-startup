import { DailyVisitChart } from "../components/DailyVisitChart";
import {
  readHistory,
  readWorkspaceSnapshot,
  saveWorkspaceSnapshot,
  saveHistory,
  type DirectoryScope,
} from "../services/storeDirectoryCache";
import { MobileRequestError } from "../services/api";
import { loadTodayItinerary, type TodayPreview } from "../services/todayItineraryCache";
import { formatTimestamp } from "../services/formatting";
import { PersonalVisitReport } from "../components/PersonalVisitReport";
import { OperationsReport } from "../components/OperationsReport";

import { VisitAction } from "../components/VisitAction";
import { openStoreDirections, hasStoreCoordinates } from "../services/directions";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { NativeIcon } from "../components/NativeIcon";
import { ActionRow as SettingsRow } from "../components/ActionRow";
import { useNetInfo } from "@react-native-community/netinfo";
import { addNotificationReceivedListener } from "expo-notifications";
import { setWorkspacePush, supportsWorkspacePush } from "../services/workspacePush";
import { arrivalsEnabled, setArrivalsEnabled } from "../services/arrivalNotifications";
import { useDeviceLock } from "../components/DeviceLock";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  useWindowDimensions,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { WorkspaceTab } from "../components/WorkspaceTabs";
import {
  FieldTrackMobileApiClient,
  type MobileDashboardMetrics,
  type MobileNotification,
  type MobileVisitSummary,
  type MobileVisitDetail,
} from "../services/api";
import {
  listVisitOperations,
  outboxScope,
  subscribeToVisitOutbox,
  syncVisitOperations,
} from "../services/visitOutbox";
import { ThemeSettings, createThemedStyles } from "../theme";
import type { MobileAuthSession, MobileTrip, MobileTripSummary } from "../types";

export function WorkspaceOverview({
  tab,
  cacheScope,
  session,
  trip,
  onSelectTrip,
  onTrips,
  onApprovals,
  onActivity,
  onNotificationTrip,
  onSignOut,
  onSwitchWorkspace,
  onSync,
  onResumeTrip,
  onNotifications,
  onReports,
  onTeam,
  onAudit,
  onWorkspaceSettings,
}: {
  cacheScope: DirectoryScope | null;
  tab: Exclude<
    WorkspaceTab,
    "Trips" | "Approvals" | "Stores" | "Team" | "Audit" | "Workspace settings"
  >;
  session: MobileAuthSession;
  trip: MobileTrip | null;
  onSelectTrip: (
    trip: MobileTrip,
    client: FieldTrackMobileApiClient,
    checkInStopId?: string
  ) => void;
  onTrips: () => void;
  onApprovals: () => void;
  onActivity: () => void;
  onNotificationTrip: (tripId: string) => void;
  onSignOut: () => void;
  onSwitchWorkspace: () => void;
  onSync: () => void;
  onResumeTrip: (checkInStopId?: string) => void;
  onNotifications: () => void;
  onReports: () => void;
  onTeam: () => void;
  onAudit: () => void;
  onWorkspaceSettings: () => void;
}) {
  const { styles, theme } = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const compactNumbers = width / fontScale < 265;
  const appearance = React.useContext(ThemeSettings);
  const lock = useDeviceLock();
  const [pushStatus, setPushStatus] = useState("");
  const [arrivals, setArrivals] = useState<boolean | null>(null);
  const [preferenceAttempt, setPreferenceAttempt] = useState(0);
  const [loadingPreferences, setLoadingPreferences] = useState(true);
  const [savingPreference, setSavingPreference] = useState(false);
  const preferenceRequest = useRef(false);
  const [preferenceError, setPreferenceError] = useState<string | null>(null);
  useEffect(() => {
    if (tab !== "Profile") return;
    let current = true;
    setLoadingPreferences(true);
    setPreferenceError(null);
    void arrivalsEnabled()
      .then((value) => {
        if (current) setArrivals(value);
      })
      .catch(() => {
        if (current)
          setPreferenceError("Could not read arrival reminder settings. Try again.");
      })
      .finally(() => {
        if (current) setLoadingPreferences(false);
      });
    return () => {
      current = false;
    };
  }, [tab, preferenceAttempt]);

  async function updatePreference(action: () => Promise<void>) {
    if (preferenceRequest.current) return;
    preferenceRequest.current = true;
    setSavingPreference(true);
    setPreferenceError(null);
    try {
      await action();
    } catch (cause) {
      setPreferenceError(
        cause instanceof Error ? cause.message : "Could not save settings. Try again."
      );
    } finally {
      preferenceRequest.current = false;
      setSavingPreference(false);
    }
  }
  const membership = session.organizations.find(
    (item) =>
      item.organization.id === session.activeOrgId &&
      item.status === "active" &&
      item.organization.status !== "suspended"
  );
  const isAdmin = membership?.role === "admin";
  const canManage = membership?.role === "manager" || isAdmin;
  const [todayItinerary, setTodayItinerary] = useState<MobileTrip | null>(null);
  const [todayPreview, setTodayPreview] = useState<TodayPreview | null>(null);
  const [cachedMetrics, setCachedMetrics] = useState(false);
  const [metrics, setMetrics] = useState<MobileDashboardMetrics | null>(null);
  const [onlyUnread, setOnlyUnread] = useState(true);
  const [inboxLimit, setInboxLimit] = useState(5);
  const [inboxTotal, setInboxTotal] = useState(0);
  const [inboxRevision, setInboxRevision] = useState(0);
  useEffect(() => {
    if (tab !== "Notifications" || !supportsWorkspacePush(session)) return;
    const subscription = addNotificationReceivedListener(({ request }) => {
      if (request.content.data?.kind === "fieldtrack-workspace") {
        setInboxRevision((value) => value + 1);
      }
    });
    return () => subscription.remove();
  }, [session, tab]);
  const [loadingInbox, setLoadingInbox] = useState(true);
  const [markingRead, setMarkingRead] = useState(false);
  const [notificationsError, setNotificationsError] = useState<string | null>(null);
  const [cachedInbox, setCachedInbox] = useState(false);
  const [notifications, setNotifications] = useState<MobileNotification[] | null>(null);
  const lastHistory = useRef<{
    client: FieldTrackMobileApiClient;
    revision: number;
    trip: typeof trip;
    time: number;
  } | null>(null);
  const [cachedHistory, setCachedHistory] = useState(false);
  const [visits, setVisits] = useState<MobileVisitSummary[]>([]);
  const [evidenceVisitId, setEvidenceVisitId] = useState<string | null>(null);
  const [visitCursor, setVisitCursor] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const pageRequest = useRef<object | null>(null);
  const [today, setToday] = useState<MobileTripSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "refreshing" | "idle">(
    tab === "Profile" ? "idle" : "loading"
  );
  const loading = loadState !== "idle";
  const [queued, setQueued] = useState<{ count: number; blocked: boolean } | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const createClient = useCallback(
    () =>
      new FieldTrackMobileApiClient({
        baseUrl: session.baseUrl,
        authToken: session.accessToken,
        orgId: session.activeOrgId ?? "",
      }),
    [session.baseUrl, session.accessToken, session.activeOrgId]
  );

  const client = useMemo(createClient, [createClient]);
  const hasCurrentTrip = trip?.status === "approved" || trip?.status === "in_progress";
  const needsOwnTrips =
    !hasCurrentTrip && (tab === "Check In" || (tab === "Home" && !canManage));
  const openWeb = (path: string) => {
    void Linking.openURL(new URL(path, session.baseUrl).toString()).catch(() =>
      setError("Could not open FieldTrack in your browser.")
    );
  };

  useEffect(() => {
    if (tab === "Profile" || !session.activeOrgId) {
      setLoadState("idle");
      return;
    }
    if (tab === "Activity") {
      const last = lastHistory.current;
      if (
        last &&
        last.client === client &&
        last.revision === revision &&
        last.trip === trip &&
        Date.now() - last.time < 15_000
      ) {
        setLoadingPage(false);
        return;
      }
      lastHistory.current = null;
    }
    let current = true;
    const request = new AbortController();
    // Cached rows may arrive before the network response. Only an explicit refresh
    // should animate the native pull-to-refresh control on these screens.
    setLoadState((state) => (state === "refreshing" ? state : "loading"));
    setLoadingPage(false);
    setPageError(null);
    setVisitCursor(null);
    setError(null);
    async function load() {
      try {
        if (tab === "Activity") {
          if (cacheScope) {
            const cached = await readHistory(cacheScope).catch(() => null);
            if (!current) return;
            if (cached) {
              setVisits(cached.items);
              setCachedHistory(true);
            }
          }
          const page = await client.listVisitsPage(session.user.id);
          if (current) {
            lastHistory.current = { client, revision, trip, time: Date.now() };
            setCachedHistory(false);
            if (cacheScope) void saveHistory(cacheScope, page).catch(() => {});
          }
          if (current) {
            setVisits(page.items);
            setVisitCursor(page.nextCursor);
          }
        } else if (needsOwnTrips) {
          const now = new Date();
          const date = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
            .toISOString()
            .slice(0, 10);
          async function listScheduledTrip() {
            const trips = await client.listTrips({ ownerUserId: session.user.id });
            return trips.find((item) => item.status === "in_progress") ??
              trips.find(
                (item) => item.status === "approved" && item.startDate <= date && item.endDate >= date
              ) ?? null;
          }
          if (tab === "Home") {
            const result = await loadTodayItinerary(
              cacheScope,
              date,
              listScheduledTrip,
              (id) => client.getExecutableTrip(id),
              request.signal
            );
            if (current) {
              setToday(result.scheduled);
              setTodayItinerary(result.itinerary);
              setTodayPreview(result.preview);
            }
          } else {
            const scheduled = await listScheduledTrip();
            if (current) setToday(scheduled);
          }
        }
      } catch (cause) {
        if (
          current &&
          tab === "Activity" &&
          cause instanceof MobileRequestError &&
          [401, 403].includes(cause.status)
        ) {
          setVisits([]);
          setCachedHistory(false);
          if (cacheScope) void saveHistory(cacheScope, null).catch(() => {});
        }
        if (current) {
          if (tab === "Home" && needsOwnTrips) {
            setToday(null);
            setTodayItinerary(null);
            setTodayPreview(null);
          }
          setError(cause instanceof Error ? cause.message : "Could not load workspace.");
        }
      } finally {
        if (current) setLoadState("idle");
      }
    }
    if (tab === "Home" && canManage) {
      const resource = isAdmin ? "dashboard:admin" : "dashboard:manager";
      void (async () => {
        try {
          const saved =
            cacheScope &&
            (await readWorkspaceSnapshot<MobileDashboardMetrics>(
              cacheScope,
              resource
            ).catch(() => null));
          if (!current) return;
          if (saved) {
            setMetrics(saved);
            setCachedMetrics(true);
          }
          const fresh = await client.getDashboardMetrics();
          if (!current) return;
          setMetrics(fresh);
          setCachedMetrics(false);
          if (cacheScope)
            void saveWorkspaceSnapshot(cacheScope, resource, fresh).catch(() => {});
        } catch (cause) {
          if (
            current &&
            cause instanceof MobileRequestError &&
            [401, 403].includes(cause.status)
          ) {
            setMetrics(null);
            setCachedMetrics(false);
            if (cacheScope)
              void saveWorkspaceSnapshot(cacheScope, resource, null).catch(() => {});
          }
        } finally {
          if (current) setLoadState("idle");
        }
      })();
    } else {
      void load();
    }
    return () => {
      current = false;
      request.abort();
      pageRequest.current = null;
    };
  }, [
    cacheScope,
    canManage,
    isAdmin,
    client,
    needsOwnTrips,
    trip,
    revision,
    session.activeOrgId,
    session.user.id,
    tab,
  ]);

  useEffect(() => {
    if (tab !== "Notifications" || !session.activeOrgId) return;
    let current = true;
    setLoadingInbox(true);
    setNotificationsError(null);
    const resource = onlyUnread ? "inbox:unread" : "inbox:all";
    type Inbox = Awaited<ReturnType<FieldTrackMobileApiClient["listNotifications"]>>;
    const apply = (result: Inbox) => {
      setNotifications(result.items);
      setInboxTotal(onlyUnread ? result.unreadCount : result.totalCount);
    };
    void (async () => {
      const saved =
        cacheScope &&
        (await readWorkspaceSnapshot<Inbox>(cacheScope, resource).catch(() => null));
      if (!current) return;
      if (saved) {
        apply(saved);
        setCachedInbox(true);
      }
      try {
        const fresh = await client.listNotifications({ onlyUnread, limit: inboxLimit });
        if (!current) return;
        apply(fresh);
        setCachedInbox(false);
        if (cacheScope)
          void saveWorkspaceSnapshot(cacheScope, resource, fresh).catch(() => {});
      } catch (cause) {
        if (!current) return;
        if (cause instanceof MobileRequestError && [401, 403].includes(cause.status)) {
          setNotifications(null);
          setCachedInbox(false);
          if (cacheScope)
            void Promise.all(
              ["inbox:unread", "inbox:all"].map((key) =>
                saveWorkspaceSnapshot(cacheScope, key, null)
              )
            ).catch(() => {});
        }
        setNotificationsError("Could not refresh notifications.");
      } finally {
        if (current) setLoadingInbox(false);
      }
    })();
    return () => {
      current = false;
    };
  }, [
    cacheScope,
    client,
    inboxLimit,
    inboxRevision,
    onlyUnread,
    revision,
    session.activeOrgId,
    tab,
  ]);

  useEffect(() => {
    if (
      !session.activeOrgId ||
      (tab !== "Sync" && tab !== "Activity" && tab !== "Profile" && (tab !== "Home" || canManage))
    )
      return;
    let current = true;
    let generation = 0;
    const scope = outboxScope(createClient(), session.user.id);
    async function readQueue() {
      const request = ++generation;
      try {
        const rows = await listVisitOperations(scope);
        if (current && request === generation) {
          const count = rows.length;
          const blocked = Boolean(rows[0]?.failure);
          setQueued((previous) =>
            previous?.count === count && previous.blocked === blocked
              ? previous
              : { count, blocked }
          );
        }
      } catch {
        if (current && request === generation) setQueued(null);
      }
    }
    const unsubscribe = subscribeToVisitOutbox((completedTripId) => {
      void readQueue();
      if (completedTripId && (tab === "Activity" || needsOwnTrips))
        setRevision((value) => value + 1);
    });
    void readQueue();
    return () => {
      current = false;
      unsubscribe();
    };
  }, [canManage, createClient, needsOwnTrips, session.activeOrgId, session.user.id, tab]);

  async function loadMoreVisits() {
    if (!visitCursor || loading || pageRequest.current) return;
    const request = {};
    pageRequest.current = request;
    setLoadingPage(true);
    setPageError(null);
    try {
      const page = await createClient().listVisitsPage(session.user.id, {
        cursor: visitCursor,
      });
      if (pageRequest.current !== request) return;
      setVisits((current) => {
        const byId = new Map(current.map((visit) => [visit.id, visit]));
        for (const visit of page.items) byId.set(visit.id, visit);
        return [...byId.values()];
      });
      setVisitCursor(page.nextCursor);
    } catch (cause) {
      if (pageRequest.current === request)
        setPageError(
          cause instanceof Error ? cause.message : "Could not load more visits."
        );
    } finally {
      if (pageRequest.current === request) {
        pageRequest.current = null;
        setLoadingPage(false);
      }
    }
  }

  async function openTrip(checkInStopId?: string) {
    if (trip && (trip.status === "approved" || trip.status === "in_progress")) {
      return onResumeTrip(checkInStopId);
    }
    if (!today) return onTrips();
    if (todayItinerary?.id === today.id)
      return onSelectTrip(todayItinerary, createClient(), checkInStopId);
    setLoadState("loading");
    setError(null);
    try {
      const client = createClient();
      onSelectTrip(await client.getExecutableTrip(today.id), client, checkInStopId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open trip.");
    } finally {
      setLoadState("idle");
    }
  }

  const currentTrip =
    trip && (trip.status === "approved" || trip.status === "in_progress") ? trip : null;
  const itinerary =
    currentTrip ?? (todayItinerary?.id === today?.id ? todayItinerary : null);
  const preview = itinerary ? null : todayPreview;
  const displayedRoute = itinerary ?? preview;
  const nextStop =
    displayedRoute?.stops.find((stop) => stop.id === displayedRoute.progress?.nextStopId) ??
    displayedRoute?.stops.find((stop) => stop.status === "planned");
  const directionStop = itinerary?.stops.find((stop) => stop.id === nextStop?.id);
  const schedule = displayedRoute?.progress?.rows.find(
    (row) => row.id === nextStop?.id
  )?.schedule;
  const stopCount = displayedRoute?.stops.length ?? 0;
  const visitedStopCount =
    displayedRoute?.stops.filter((stop) => stop.status === "visited").length ?? 0;
  const refreshing =
    tab === "Home" || tab === "Activity"
      ? loadState === "refreshing"
      : tab === "Notifications"
        ? loadingInbox
        : loading;
  const refresh = () => {
    setLoadState("refreshing");
    setRevision((value) => value + 1);
  };

  const managementDashboard = tab === "Home" && canManage;
  const heading = (
    <View style={[styles.header, managementDashboard && styles.dashboardHeader]}>
      {managementDashboard ? (
        <>
          <Text style={[styles.dashboardContext, compactNumbers && styles.largeTextCaption]}>{isAdmin ? "Organization" : "Assigned team"}</Text>
          <Text accessibilityRole="header" style={[styles.dashboardTitle, compactNumbers && styles.largeTextHeading]}>
            {isAdmin ? "Operations overview" : "Team dispatch"}
          </Text>
        </>
      ) : <WorkspaceHeader
        title={
          tab === "Home"
            ? "Field schedule"
            : tab === "Activity"
              ? "Visit history"
              : tab === "Check In"
                ? "Visits"
                : tab === "Profile"
                  ? "Settings and profile"
                  : tab === "Reports" && !canManage
                    ? "My reports"
                    : tab
        }
        context={
          tab === "Home" && !canManage
            ? new Intl.DateTimeFormat(undefined, {
                weekday: "long",
                month: "long",
                day: "numeric",
              }).format(new Date())
            : membership?.organization.name
        }
      />}
      {preview && (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.text}>
            Saved itinerary. Reconnect and refresh to start a visit.
          </Text>
          {!error && <Action text="Refresh" onPress={refresh} disabled={loading} />}
        </>
      )}
      {error && (
        <>
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
          {tab !== "Profile" && (
            <Action text="Refresh" onPress={refresh} disabled={loading} />
          )}
        </>
      )}
    </View>
  );

  const queueNotice = queued && queued.count > 0 && (
    <View style={[styles.card, styles.queueNotice]} accessibilityLiveRegion="polite">
      <Text style={styles.title}>
        {queued.blocked ? "Sync needs attention" : "Waiting to sync"}
      </Text>
      <Text style={styles.text}>
        {queued.count} {queued.count === 1 ? "action is" : "actions are"} saved on this
        device.
      </Text>
      {queued.blocked && (
        <Action text="Open visit itinerary" onPress={() => void openTrip()} light />
      )}
    </View>
  );

  if (tab === "Sync")
    return (
      <ScrollView contentContainerStyle={styles.content}>
        {heading}
        <SyncMetrics count={queued?.count} compact={compactNumbers} />
        <Text accessibilityLiveRegion="polite" style={styles.tripTitle}>
          {queued === null
            ? "Queue status unavailable"
            : queued.blocked
              ? "Action needs attention"
              : queued.count
                ? "Waiting to upload"
                : "All visit actions synced"}
        </Text>
        {!queued && <Text style={styles.text}>Open this screen again to reload the local queue.</Text>}
        {!!queued?.count && (
          <Action
            text={syncBusy ? "Checking queue…" : "Sync pending actions"}
            disabled={syncBusy}
            onPress={() => {
              setSyncBusy(true);
              void syncVisitOperations(outboxScope(client, session.user.id), client)
                .catch(() => setError("Could not synchronize this queue."))
                .finally(() => setSyncBusy(false));
            }}
          />
        )}
        {queued?.blocked && <Action text="Open trips" onPress={onTrips} />}
      </ScrollView>
    );
  if (tab === "Activity") {
    const activeCount = visits.filter((visit) => visit.status === "in_progress").length;
    return (
      <FlatList
        style={styles.page}
        contentContainerStyle={styles.content}
        initialNumToRender={5}
        maxToRenderPerBatch={6}
        windowSize={7}
        data={visits}
        refreshing={refreshing}
        onRefresh={refresh}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={
          <>
            {heading}
            {queueNotice}
            {visits.length > 0 && (
              <View style={styles.section}>
                {visitCursor && <Text style={styles.dashboardSupporting}>Loaded visits</Text>}
                <View style={[styles.metrics, compactNumbers && styles.metricsList]}>
                  <View style={[styles.kpi, compactNumbers && styles.metricRow]}>
                    <Text style={styles.metricValue}>{visits.length - activeCount}</Text>
                    <Text style={styles.text}>Completed</Text>
                  </View>
                  <View style={[styles.kpi, compactNumbers && styles.metricRow]}>
                    <Text style={styles.metricValue}>{activeCount}</Text>
                    <Text style={styles.text}>In progress</Text>
                  </View>
                </View>
              </View>
            )}
            {cachedHistory && (
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                Showing saved visit history
              </Text>
            )}
          </>
        }
        ListFooterComponent={
          visitCursor && !loading ? (
            <View style={styles.section}>
              {pageError && (
                <Text style={styles.error} accessibilityRole="alert">
                  {pageError}
                </Text>
              )}
              <Action
                text={
                  loadingPage
                    ? "Loading more visits…"
                    : pageError
                      ? "Retry loading visits"
                      : "Load more visits"
                }
                disabled={loadingPage}
                onPress={() => void loadMoreVisits()}
              />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          loading ? (
            <View style={styles.section}>
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                Loading visit history…
              </Text>
              {[0, 1, 2].map((row) => (
                <View key={row} style={styles.dispatchRow} accessible={false}>
                  <View style={styles.stopMarker} />
                  <View style={styles.stopDescription}>
                    <View style={styles.historyPlaceholderTitle} />
                    <View style={styles.historyPlaceholderDetail} />
                  </View>
                </View>
              ))}
            </View>
          ) : !error ? (
            <Text style={styles.text}>No visits recorded yet.</Text>
          ) : undefined
        }
        renderItem={({ item }) => {
          const expanded = evidenceVisitId === item.id;
          const status = visitStatusLabel(item.status);
          const elapsed =
            item.checkedInAt && item.checkedOutAt
              ? Date.parse(item.checkedOutAt) - Date.parse(item.checkedInAt)
              : NaN;
          return (
            <View style={styles.section}>
              <Pressable
                style={styles.dispatchRow}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                accessibilityHint={expanded ? "Hide details" : "Show visit details and evidence"}
                android_ripple={{ color: theme.colors.primarySoft }}
                onPress={() => setEvidenceVisitId(expanded ? null : item.id)}
              >
                <View style={styles.stopMarker}>
                  <NativeIcon name="store" size={18} color={theme.colors.link} />
                </View>
                <View style={styles.stopDescription}>
                  <Text style={styles.storeName}>{item.storeName || status}</Text>
                  <Text style={styles.dashboardSupporting}>
                    {formatTimestamp(item.checkedInAt)}
                    {item.storeName ? ` · ${status}` : ""}
                    {elapsed > 0
                      ? elapsed < 60_000 ? " · <1 min" : ` · ${Math.floor(elapsed / 60_000)} min`
                      : ""}
                  </Text>
                </View>
                <View style={expanded && styles.historyExpanded}>
                  <NativeIcon name="next" size={18} color={theme.colors.link} />
                </View>
              </Pressable>
              {expanded && (
                <View style={styles.section}>
                  <Text style={styles.text}>Check-in {formatTimestamp(item.checkedInAt)}</Text>
                  <Text style={styles.text}>Check-out {formatTimestamp(item.checkedOutAt)}</Text>
                  {item.notes ? <Text style={styles.text}>{item.notes}</Text> : null}
                  <VisitHistoryEvidence visitId={item.id} createClient={createClient} />
                </View>
              )}
            </View>
          );
        }}
      />
    );
  }

  const inbox = tab === "Notifications" && (
    <View style={styles.section}>
      {cachedInbox && <Text style={styles.text}>Showing last saved notifications</Text>}
      <Action
        light
        text={onlyUnread ? "Show notification history" : "Show unread only"}
        disabled={markingRead}
        onPress={() => {
          setNotifications(null);
          setCachedInbox(false);
          setInboxTotal(0);
          setInboxLimit(5);
          setOnlyUnread(!onlyUnread);
        }}
      />
      {notificationsError ? (
        <Text style={styles.error} accessibilityRole="alert">
          {notificationsError}
        </Text>
      ) : null}
      {notificationsError && (
        <Action
          text="Retry inbox"
          disabled={loadingInbox}
          onPress={() => setInboxRevision((value) => value + 1)}
        />
      )}
      {loadingInbox && (
        <ActivityIndicator
          accessibilityLabel="Loading notifications"
          color={theme.colors.primary}
        />
      )}
      {!loadingInbox && !notificationsError && notifications?.length === 0 && (
        <Text style={styles.text}>
          {onlyUnread ? "You’re caught up." : "No notifications yet."}
        </Text>
      )}
      {notifications?.map((item) => (
        <View key={item.auditEventId} style={styles.notificationRow}>
          <Text style={styles.title}>{item.title}</Text>
          {!item.isRead && <Text style={styles.notificationUnread}>Unread</Text>}
          <Text style={styles.text}>{item.message}</Text>
          <View style={styles.notificationActions}>
            {item.tripId && (
              <Action
                light
                text="View trip"
                onPress={() => {
                  if (item.tripId) onNotificationTrip(item.tripId);
                }}
              />
            )}
            {!item.tripId && item.actionHref?.startsWith("/trips#follow-up-") && (
              <Action
                light
                text="Open follow-up in browser"
                onPress={() => {
                  void Linking.openURL(
                    new URL(
                      item.actionHref ?? "/trips",
                      createClient().getBaseUrl()
                    ).toString()
                  ).catch(() => setNotificationsError("Could not open the follow-up."));
                }}
              />
            )}
            {!item.isRead && (
              <Action
                light
                text="Mark as read"
                disabled={markingRead || loadingInbox}
                onPress={() => {
                  setMarkingRead(true);
                  void createClient()
                    .markNotificationRead(item.auditEventId)
                    .then(async () => {
                      if (cacheScope)
                        await Promise.all(
                          ["inbox:unread", "inbox:all"].map((key) =>
                            saveWorkspaceSnapshot(cacheScope, key, null)
                          )
                        ).catch(() => {});
                      setNotifications(
                        (current) =>
                          current?.flatMap((entry) =>
                            entry.auditEventId !== item.auditEventId
                              ? [entry]
                              : onlyUnread
                                ? []
                                : [{ ...entry, isRead: true }]
                          ) ?? null
                      );
                      setInboxRevision((value) => value + 1);
                    })
                    .catch(() =>
                      setNotificationsError(
                        "Could not mark notification as read. Try again."
                      )
                    )
                    .finally(() => setMarkingRead(false));
                }}
              />
            )}
          </View>
        </View>
      ))}
      {!notificationsError &&
        notifications &&
        notifications.length < inboxTotal &&
        (inboxLimit < 100 ? (
          <Action
            text="Show more notifications"
            disabled={loadingInbox || markingRead}
            onPress={() => setInboxLimit((value) => Math.min(100, value + 15))}
          />
        ) : (
          <Text style={styles.text}>
            Showing the latest {notifications.length} notifications.
          </Text>
        ))}
    </View>
  );

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={
        tab === "Profile" ? undefined : (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
          />
        )
      }
    >
      {heading}
      {tab === "Notifications" ? (
        inbox
      ) : tab === "Reports" ? (
        canManage ? (
          <OperationsReport
            cacheScope={cacheScope}
            client={client}
            revision={revision}
            admin={isAdmin}
          />
        ) : (
          <PersonalVisitReport
            cacheScope={cacheScope}
            client={client}
            revision={revision}
          />
        )
      ) : tab === "Profile" ? (
        <>
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.title}>
              Appearance
            </Text>
            <View accessibilityRole="radiogroup" style={styles.notificationActions}>
              {(["system", "light", "dark"] as const).map((mode) => (
                <VisitAction
                  key={mode}
                  title={mode.charAt(0).toUpperCase() + mode.slice(1)}
                  checked={appearance.preference === mode}
                  onPress={() => appearance.select(mode)}
                />
              ))}
            </View>
          </View>
          <View>
            <SettingsRow
              icon="workspace"
              title="Workspace"
              detail={membership ? `${membership.organization.name} · ${isAdmin ? "Admin" : canManage ? "Manager" : "Employee"}` : "Workspace access pending"}
              onPress={onSwitchWorkspace}
            />
            <SettingsRow
              icon="bell"
              title="Arrival reminders"
              detail={loadingPreferences ? "Loading" : arrivals === null ? "Unavailable" : arrivals ? "Enabled" : "Off"}
              label={loadingPreferences ? "Loading arrival settings…" : arrivals ? "Turn off arrival reminders" : "Turn on arrival reminders"}
              disabled={savingPreference || loadingPreferences || arrivals === null}
              onPress={() =>
                void updatePreference(async () => {
                  const next = !arrivals;
                  await setArrivalsEnabled(next);
                  setArrivals(next);
                })
              }
            />
            {preferenceError && (
              <Text accessibilityRole="alert" style={styles.error}>
                {preferenceError}
              </Text>
            )}
            {arrivals === null && !loadingPreferences && (
              <SettingsRow icon="settings" title="Retry loading settings" onPress={() => setPreferenceAttempt((value) => value + 1)} />
            )}
            {savingPreference && (
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                Saving settings…
              </Text>
            )}
            <SettingsRow
              icon="sync"
              title="Synchronization"
              detail={queued === null ? "Queue status unavailable" : `${queued.count} pending ${queued.count === 1 ? "action" : "actions"}`}
              onPress={onSync}
            />
            <SettingsRow icon="history" title="Visit history" onPress={onActivity} />
            <SettingsRow icon="bell" title="Notifications" onPress={onNotifications} />
            {canManage && (
              <>
                <SettingsRow icon="visits" title="Review visits on the web" onPress={() => openWeb("/visits")} />
                <SettingsRow icon="reports" title="Reports on the web" onPress={() => openWeb("/reports")} />
                <SettingsRow icon="store" title="Stores on the web" onPress={() => openWeb("/stores")} />
              </>
            )}
            {isAdmin && (
              <>
                <SettingsRow icon="team" title="People and teams" onPress={onTeam} />
                <SettingsRow icon="history" title="Audit log" onPress={onAudit} />
                <SettingsRow icon="settings" title="Workspace settings" onPress={onWorkspaceSettings} />
              </>
            )}
          </View>
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.title}>Account</Text>
            <Text style={styles.text}>{session.user.email}</Text>
            <Text style={styles.text}>
              Visit location is captured at check-in and when available at checkout.
              Nearby store reminders are optional.
            </Text>
            <View>
              <SettingsRow
                icon="shield"
                title="Device lock"
                detail={lock.enabled ? "Enabled" : "Off"}
                label={lock.enabled ? "Disable device lock" : "Enable device lock"}
                disabled={savingPreference}
                onPress={() => void updatePreference(lock.toggle)}
              />
              {supportsWorkspacePush(session) && (
                <>
                  {([true, false] as const).map((enable) => (
                    <SettingsRow
                      key={String(enable)}
                      icon="bell"
                      title={enable ? "Enable workspace notifications" : "Disable workspace notifications"}
                      disabled={savingPreference}
                      onPress={() =>
                        void updatePreference(async () => {
                          setPushStatus("");
                          await setWorkspacePush(session, enable);
                          setPushStatus(
                            enable
                              ? "Workspace notifications enabled."
                              : "Workspace notifications disabled."
                          );
                        })
                      }
                    />
                  ))}
                  {pushStatus ? (
                    <Text accessibilityLiveRegion="polite" style={styles.text}>
                      {pushStatus}
                    </Text>
                  ) : null}
                </>
              )}
              <SettingsRow icon="signOut" title="Sign out" onPress={onSignOut} />
            </View>
          </View>
        </>
      ) : (
        <>
          {(tab !== "Home" || !canManage) && (
            <>
              <View style={styles.section}>
                {stopCount > 0 ? (
                  <>
                    <View style={[styles.metrics, compactNumbers && styles.metricsList]}>
                      {[
                        [visitedStopCount + "/" + stopCount, "Stops visited"],
                        [
                          displayedRoute?.stops.filter((s) => s.status === "planned").length,
                          "Remaining",
                        ],
                        [queued?.count ?? "—", "Pending sync"],
                      ].map(([value, label]) => (
                        <View style={[styles.kpi, compactNumbers && styles.metricRow]} key={label}>
                          <Text style={styles.metricValue}>{value}</Text>
                          <Text style={[styles.text, compactNumbers && styles.metricLabel]}>{label}</Text>
                        </View>
                      ))}
                    </View>
                    <View
                      accessible
                      accessibilityRole="progressbar"
                      accessibilityLabel="Stops visited"
                      accessibilityValue={{
                        min: 0,
                        max: stopCount,
                        now: visitedStopCount,
                      }}
                      style={styles.track}
                    >
                      <View
                        style={{
                          width: `${(100 * visitedStopCount) / stopCount}%`,
                          height: 4,
                          backgroundColor: theme.colors.link,
                        }}
                      />
                    </View>
                  </>
                ) : (
                  <Text style={styles.tripTitle}>
                    {today?.title ?? preview?.title ??
                      (loading
                        ? "Finding your trip…"
                        : error
                          ? "Trip unavailable"
                          : "No trip scheduled")}
                  </Text>
                )}
                {!nextStop && !preview && (
                  <Action
                    text={
                      currentTrip
                        ? "Open itinerary"
                        : today
                          ? "Open trip"
                          : "Browse trips"
                    }
                    disabled={loading}
                    onPress={() => void openTrip()}
                    full
                  />
                )}
              </View>
              {nextStop && (
                <View style={[styles.card, styles.nextCard]}>
                  <Text style={styles.focusLabel}>
                    Next visit · Stop {nextStop.sequenceNumber}
                  </Text>
                  <Text accessibilityRole="header" style={styles.focusTitle}>
                    {nextStop.storeName}
                  </Text>
                  <Text style={styles.focusText}>
                    {[nextStop.addressLine1, nextStop.city].filter(Boolean).join(", ")}
                  </Text>
                  {schedule && <Text style={styles.focusText}>{schedule}</Text>}
                  {!preview && (
                    <View style={styles.notificationActions}>
                      {directionStop && hasStoreCoordinates(directionStop) && (
                        <Action
                          text="Directions"
                          onPress={() => {
                            void openStoreDirections(directionStop).catch(() =>
                              setError("Could not open directions.")
                            );
                          }}
                        />
                      )}
                      <Action
                        text={queued && queued.count > 0 ? "Open itinerary" : "Check in"}
                        disabled={loading && !currentTrip}
                        onPress={() =>
                          void openTrip(
                            queued && queued.count > 0 ? undefined : nextStop.id
                          )
                        }
                      />
                    </View>
                  )}
                </View>
              )}
              {tab === "Home" && queueNotice}
            </>
          )}

          {tab === "Home" && !canManage && displayedRoute && displayedRoute.stops.length > 0 && (
            <View style={styles.section}>
              <Text accessibilityRole="header" style={styles.title}>
                Route sequence
              </Text>
              <View style={styles.storeList}>
                {displayedRoute.stops.map((stop) => (
                  <Pressable
                    key={stop.id}
                    disabled={Boolean(preview)}
                    accessibilityRole={preview ? undefined : "button"}
                    accessibilityLabel={preview ? undefined : `View itinerary for ${stop.storeName}`}
                    onPress={preview ? undefined : () => void openTrip()}
                    android_ripple={{ color: theme.colors.primarySoft }}
                    style={styles.itineraryRow}
                  >
                    <View
                      style={[
                        styles.stopMarker,
                        stop.status === "visited" && styles.visitedMarker,
                      ]}
                    >
                      {stop.status === "visited" ? (
                        <NativeIcon
                          name="check"
                          size={18}
                          color={theme.colors.emeraldText}
                        />
                      ) : (
                        <Text style={styles.nextLabel}>{stop.sequenceNumber}</Text>
                      )}
                    </View>
                    <View style={styles.stopDescription}>
                      <Text style={styles.storeName}>{stop.storeName}</Text>
                      <Text style={styles.text}>
                        {stop.status === "visited"
                          ? "Visited"
                          : stop.status === "skipped"
                            ? "Skipped"
                            : "Upcoming"}
                      </Text>
                    </View>
                    {!preview && <NativeIcon name="next" size={18} color={theme.colors.textMuted} />}
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {tab === "Home" && canManage && (
            <View style={styles.section}>
              {cachedMetrics && (
                <Text style={styles.text}>Showing last saved metrics</Text>
              )}
              {metrics ? (
                <View style={[styles.metrics, compactNumbers && styles.metricsList]}>
                  {(isAdmin
                    ? [
                        [
                          metrics.fieldStaffCount === undefined
                            ? "Travelers"
                            : "Field staff",
                          metrics.fieldStaffCount ?? metrics.activeTravelers ?? "—",
                        ],
                        ["Live routes", metrics.tripsByStatus?.in_progress ?? "—"],
                        [
                          "Completion",
                          metrics.completedVisits + metrics.pendingVisits > 0
                            ? Math.round(
                                (100 * metrics.completedVisits) /
                                  (metrics.completedVisits + metrics.pendingVisits)
                              ) + "%"
                            : "—",
                        ],
                      ]
                    : [
                        ["On route", metrics.tripsByStatus?.in_progress ?? "—"],
                        ["Exceptions", metrics.exceptionsRequiringAttention],
                        ["To review", metrics.tripsAwaitingApproval],
                      ]
                  ).map(([label, value]) => (
                    <View key={label} style={[styles.kpi, compactNumbers && styles.dashboardMetricRow]}>
                      <Text style={styles.metricValue}>{value}</Text>
                      <Text style={[styles.dashboardSupporting, compactNumbers && styles.metricLabel]}>{label}</Text>
                    </View>
                  ))}
                </View>
              ) : loading ? (
                <View accessibilityLabel="Loading operations" style={[styles.metrics, compactNumbers && styles.metricsList]}>
                  {[0, 1, 2].map((item) => <View key={item} style={styles.kpiPlaceholder} />)}
                </View>
              ) : (
                <Text style={styles.text}>
                  Team metrics unavailable. Pull to refresh.
                </Text>
              )}
              {!isAdmin && metrics && metrics.exceptionsRequiringAttention > 0 && (
                <View style={styles.dispatchFocus}>
                  <Text style={[styles.focusLabel, compactNumbers && styles.largeTextCaption]}>ATTENTION REQUIRED</Text>
                  <Text style={[styles.focusTitle, compactNumbers && styles.largeTextTitle]}>
                    {metrics.exceptionPreview?.storeName ?? (metrics.exceptionsRequiringAttention + (metrics.exceptionsRequiringAttention === 1 ? " visit exception" : " visit exceptions"))}
                  </Text>
                  {metrics.exceptionPreview && <Text style={[styles.focusText, compactNumbers && styles.largeTextBody]}>{metrics.exceptionPreview.reason}</Text>}
                  <Pressable
                    accessibilityRole="button"
                    style={styles.dispatchAction}
                    android_ripple={{ color: theme.colors.borderSubtle }}
                    onPress={() => {
                      if (metrics.exceptionPreview) onNotificationTrip(metrics.exceptionPreview.tripId);
                      else onTrips();
                    }}
                  >
                    <Text style={[styles.dispatchActionLabel, compactNumbers && styles.largeTextBody]}>Review assignments</Text>
                  </Pressable>
                </View>
              )}
              {isAdmin && metrics?.dailyCompletions && <DailyVisitChart days={metrics.dailyCompletions} />}
              {!isAdmin && <Text accessibilityRole="header" style={[styles.title, compactNumbers && styles.largeTextTitle]}>Decision queue</Text>}
              {(isAdmin ? [
                { icon: "calendar", label: "Territory performance", detail: "Compare weekly visit totals", open: onReports },
                { icon: "team", label: "Team directory", detail: "Review organization coverage", open: onTeam },
              ] as const : [
                { icon: "approvals", label: "Review approvals", detail: "Requests awaiting a decision", open: onApprovals },
                { icon: "team", label: "Team coverage", detail: "View team assignments", open: onTeam },
              ] as const).map((row) => (
                <Pressable key={row.label} accessibilityRole="button" style={styles.dispatchRow} onPress={row.open}>
                  <View style={styles.stopMarker}>
                    <NativeIcon name={row.icon} size={18} color={theme.colors.link} />
                  </View>
                  <View style={styles.stopDescription}>
                    <Text style={[styles.storeName, compactNumbers && styles.largeTextBody]}>{row.label}</Text>
                    <Text style={[styles.dashboardSupporting, compactNumbers && styles.largeTextCaption]}>{row.detail}</Text>
                  </View>
                  <NativeIcon name="next" color={theme.colors.link} />
                </Pressable>
              ))}
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
}

function SyncMetrics({ count, compact }: { count?: number; compact: boolean }) {
  const { styles } = useStyles();
  const { isConnected, isInternetReachable } = useNetInfo();
  const connection = isConnected === false
    ? "Offline"
    : isInternetReachable === true ? "Online"
    : isConnected && isInternetReachable === false ? "Limited" : "Checking…";
  return (
    <View style={[styles.metrics, compact && styles.metricsList]}>
      <View
        accessible
        accessibilityLabel={count === undefined
          ? "Pending action count unavailable"
          : count + (count === 1 ? " pending action" : " pending actions") + " on this device."}
        style={[styles.kpi, compact && styles.metricRow]}
      >
        <Text style={styles.metricValue}>{count ?? "—"}</Text>
        <Text style={styles.text}>Pending actions</Text>
      </View>
      <View style={[styles.kpi, compact && styles.metricRow]}>
        <Text style={styles.metricValue}>{connection}</Text>
        <Text style={styles.text}>Connection</Text>
      </View>
    </View>
  );
}

function visitStatusLabel(status: MobileVisitSummary["status"]) {
  if (status === "reviewed") return "Reviewed visit";
  if (status === "submitted") return "Completed visit";
  if (status === "in_progress") return "Visit in progress";
  return "Visit not started";
}

function VisitHistoryEvidence({
  visitId,
  createClient,
}: {
  visitId: string;
  createClient: () => FieldTrackMobileApiClient;
}) {
  const { styles, theme } = useStyles();
  const [files, setFiles] = useState<MobileVisitDetail["evidence"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const active = useRef(false);
  const openingRequest = useRef(false);

  useEffect(() => {
    let current = true;
    active.current = true;
    setError(null);
    void createClient()
      .getVisit(visitId)
      .then((detail) => {
        if (current) setFiles(detail.evidence);
      })
      .catch(() => {
        if (current) setError("Could not load visit evidence.");
      });
    return () => {
      current = false;
      active.current = false;
    };
  }, [attempt, createClient, visitId]);

  async function openFile(id: string) {
    if (openingRequest.current) return;
    openingRequest.current = true;
    setOpening(true);
    setError(null);
    try {
      const link = await createClient().getEvidenceLink(visitId, id);
      const parsed = new URL(link);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
        throw new Error("Invalid evidence URL");
      if (active.current) await Linking.openURL(link);
    } catch {
      if (active.current) setError("Could not open the attachment. Try again.");
    } finally {
      openingRequest.current = false;
      if (active.current) setOpening(false);
    }
  }

  return (
    <View style={styles.section}>
      {error && (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {!files &&
        (error ? (
          <Action
            text="Retry loading evidence"
            onPress={() => setAttempt((value) => value + 1)}
          />
        ) : (
          <ActivityIndicator
            accessibilityLabel="Loading evidence"
            color={theme.colors.primary}
          />
        ))}
      {files?.length === 0 && (
        <Text style={styles.text}>No attachments for this visit.</Text>
      )}
      {files?.map((file, index) => (
        <Action
          key={file.id}
          text={
            file.caption?.trim() ||
            `${file.fileType === "application/pdf" ? "PDF" : "Photo"} ${index + 1}`
          }
          disabled={opening}
          onPress={() => void openFile(file.id)}
        />
      ))}
      {opening && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          Opening attachment…
        </Text>
      )}
    </View>
  );
}

function Action({
  text,
  onPress,
  disabled,
  light,
  full,
}: {
  text: string;
  onPress: () => void;
  disabled?: boolean;
  light?: boolean;
  full?: boolean;
}) {
  return (
    <VisitAction
      title={text}
      onPress={onPress}
      disabled={disabled}
      primary={!light}
      full={full}
    />
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    page: { flex: 1 },
    content: {
      padding: theme.space.lg,
      gap: theme.space.lg,
      width: "100%",
      maxWidth: 720,
      alignSelf: "center",
    },
    header: { gap: 4, paddingVertical: 8 },
    dashboardHeader: { paddingVertical: 0 },
    // A distinct type scale forces fresh Android text measurements when the
    // dashboard changes to stacked rows. System font scaling stays enabled.
    largeTextHeading: { fontSize: 24 },
    largeTextTitle: { fontSize: 19 },
    largeTextBody: { fontSize: theme.type.body },
    largeTextCaption: { fontSize: 12 },
    dashboardContext: { color: theme.colors.link, fontWeight: "700", fontSize: 11 },
    dashboardTitle: { color: theme.colors.textPrimary, fontWeight: "700", fontSize: theme.type.screen },
    dashboardSupporting: { color: theme.colors.textSecondary, fontSize: theme.type.supporting },
    section: { gap: 8 },
    historyExpanded: { transform: [{ rotate: "90deg" }] },
    historyPlaceholderTitle: {
      width: "38%", height: 14, borderRadius: 4, backgroundColor: theme.colors.primarySoft,
    },
    historyPlaceholderDetail: {
      width: "66%", height: 12, borderRadius: 4, backgroundColor: theme.colors.primarySoft,
    },
    kpiPlaceholder: { flex: 1, minHeight: 45, borderRadius: 8, backgroundColor: theme.colors.primarySoft },
    dispatchFocus: { padding: 16, gap: 8, borderRadius: 12, backgroundColor: theme.colors.obsidianHero, alignItems: "flex-start" },
    dispatchAction: {
      minHeight: theme.control.target, justifyContent: "center", paddingHorizontal: 16,
      paddingVertical: 8, borderRadius: theme.radii.input, backgroundColor: "#D7EEF3", overflow: "hidden",
    },
    dispatchActionLabel: { color: "#042933", fontWeight: "700", fontSize: theme.type.supporting },
    dispatchRow: {
      minHeight: 54,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSubtle,
      paddingVertical: 6,
    },
    notificationRow: {
      gap: 5,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSubtle,
    },
    notificationUnread: { color: theme.colors.link, fontWeight: "600" },
    notificationActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    tripSummary: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
    kpi: {
      flex: 1,
      minWidth: 78,
      paddingLeft: 8,
      borderLeftWidth: 1,
      borderLeftColor: theme.colors.borderSubtle,
    },
    track: { height: 4, backgroundColor: theme.colors.borderSubtle },
    focusTitle: { color: "#FFFFFF", fontWeight: "700", fontSize: 21 },
    focusLabel: { color: "#C6E4ED", fontWeight: "700", fontSize: 13 },
    focusText: { color: "#E0EDF0", fontSize: 15 },
    nextCard: {
      borderRadius: 10,
      padding: 16,
      backgroundColor: "#073E50",
      borderColor: theme.colors.primarySoft,
    },
    queueNotice: { backgroundColor: theme.colors.warningSoft },
    nextLabel: {
      color: theme.colors.link,
      fontSize: theme.type.supporting,
      fontWeight: "600",
    },
    itineraryRow: {
      flexDirection: "row",
      gap: 12,
      paddingVertical: 9,
      paddingHorizontal: 10,
      minHeight: 56,
      alignItems: "center",
      borderBottomWidth: 1,
      borderColor: theme.colors.borderSubtle,
    },
    storeList: {
      backgroundColor: theme.colors.surfaceCard,
      borderWidth: 1,
      borderColor: theme.colors.borderSubtle,
      borderRadius: theme.radii.card,
      overflow: "hidden",
    },
    storeName: { color: theme.colors.textPrimary, fontWeight: "600", fontSize: 15 },
    stopMarker: {
      width: 34,
      height: 34,
      borderRadius: 8,
      backgroundColor: theme.colors.primarySoft,
      justifyContent: "center",
      alignItems: "center",
    },
    visitedMarker: { backgroundColor: theme.colors.emeraldSoft },
    stopDescription: { flex: 1, gap: 4 },
    tripTitle: {
      color: theme.colors.textPrimary,
      fontSize: theme.type.section,
      fontWeight: "700",
    },
    metrics: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    metricsList: { flexDirection: "column", flexWrap: "nowrap" },
    dashboardMetricRow: {
      flexGrow: 0,
      flexBasis: "auto",
      flexDirection: "row",
      alignItems: "center",
      gap: theme.space.md,
    },
    metricRow: {
      flexBasis: "auto",
      flexDirection: "row",
      alignItems: "center",
      gap: theme.space.md,
    },
    metricLabel: { flex: 1 },
    metric: { flexGrow: 1, flexBasis: "45%", marginBottom: 0 },
    metricValue: {
      fontSize: theme.type.metric,
      fontVariant: ["tabular-nums"],
      fontWeight: "600",
      color: theme.colors.textPrimary,
    },
    heading: { color: theme.colors.textPrimary, fontSize: 28, fontWeight: "600" },
    title: { color: theme.colors.textPrimary, fontSize: 18, fontWeight: "600" },
    text: { color: theme.colors.textSecondary, fontSize: 15 },
    error: { color: theme.colors.dangerText },
    card: {
      backgroundColor: theme.colors.surfaceCard,
      borderColor: theme.colors.borderSubtle,
      borderBottomWidth: StyleSheet.hairlineWidth,
      paddingVertical: 8,
      gap: 8,
    },
  })
);
