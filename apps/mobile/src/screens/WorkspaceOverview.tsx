import { formatTimestamp } from "../services/formatting";
import { OperationsReport } from "../components/OperationsReport";
import { RouteProgress } from "../components/RouteProgress";
import { VisitAction } from "../components/VisitAction";
import { openStoreDirections, hasStoreCoordinates } from "../services/directions";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { NativeIcon } from "../components/NativeIcon";
import { setWorkspacePush, supportsWorkspacePush } from "../services/workspacePush";
import { addNotificationReceivedListener } from "expo-notifications";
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
} from "../services/visitOutbox";
import { createThemedStyles } from "../theme";
import type { MobileAuthSession, MobileTrip, MobileTripSummary } from "../types";

export function WorkspaceOverview({
  tab,
  inboxFirst,
  session,
  trip,
  onSelectTrip,
  onTrips,
  onApprovals,
  onActivity,
  onNotificationTrip,
  onSignOut,
  onResumeTrip,
  onNotifications,
}: {
  tab: Exclude<WorkspaceTab, "Trips" | "Approvals">;
  inboxFirst: boolean;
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
  onResumeTrip: (checkInStopId?: string) => void;
  onNotifications: () => void;
}) {
  const { styles, theme } = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const compactNumbers = width / fontScale < 265;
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
  const [loadingMetrics, setLoadingMetrics] = useState(tab === "Home" && canManage);
  const [metrics, setMetrics] = useState<MobileDashboardMetrics | null>(null);
  const [onlyUnread, setOnlyUnread] = useState(true);
  const [inboxLimit, setInboxLimit] = useState(5);
  const [inboxTotal, setInboxTotal] = useState(0);
  const [inboxRevision, setInboxRevision] = useState(0);
  useEffect(() => {
    const subscription = addNotificationReceivedListener(notification => {
      if (notification.request.content.data?.kind === "fieldtrack-workspace") {
        setInboxRevision(value => value + 1);
      }
    });
    return () => subscription.remove();
  }, []);
  const [loadingInbox, setLoadingInbox] = useState(true);
  const [markingRead, setMarkingRead] = useState(false);
  const [notificationsError, setNotificationsError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<MobileNotification[] | null>(null);
  const [visits, setVisits] = useState<MobileVisitSummary[]>([]);
  const [evidenceVisitId, setEvidenceVisitId] = useState<string | null>(null);
  const [visitCursor, setVisitCursor] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const pageRequest = useRef<object | null>(null);
  const [today, setToday] = useState<MobileTripSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(tab !== "Profile");
  const [queued, setQueued] = useState<{ count: number; blocked: boolean } | null>(null);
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
      setLoading(false);
      return;
    }
    let current = true;
    setLoading(true);
    setLoadingPage(false);
    setPageError(null);
    setVisitCursor(null);
    setError(null);
    async function load() {
      try {
        if (tab === "Activity") {
          const page = await client.listVisitsPage(session.user.id);
          if (current) {
            setVisits(page.items);
            setVisitCursor(page.nextCursor);
          }
        } else if (needsOwnTrips) {
          const now = new Date();
          const date = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
            .toISOString()
            .slice(0, 10);
          const trips = await client.listTrips({ ownerUserId: session.user.id });
          const scheduled =
            trips.find((item) => item.status === "in_progress") ??
            trips.find(
              (item) =>
                item.status === "approved" &&
                item.startDate <= date &&
                item.endDate >= date
            ) ??
            null;
          if (current) setToday(scheduled);
          if (tab === "Home" && scheduled) {
            const itinerary = await client.getExecutableTrip(scheduled.id);
            if (current) setTodayItinerary(itinerary);
          }
        }
      } catch (cause) {
        if (current)
          setError(cause instanceof Error ? cause.message : "Could not load workspace.");
      } finally {
        if (current) setLoading(false);
      }
    }
    if (tab === "Home" && canManage) {
      setLoadingMetrics(true);
      void client
        .getDashboardMetrics()
        .then((summary) => {
          if (current) setMetrics(summary);
        })
        .catch(() => {
          if (current) setMetrics(null);
        })
        .finally(() => {
          if (current) setLoadingMetrics(false);
        });
    }
    void load();
    return () => {
      current = false;
      pageRequest.current = null;
    };
  }, [
    canManage,
    client,
    needsOwnTrips,
    revision,
    session.activeOrgId,
    session.user.id,
    tab,
  ]);

  useEffect(() => {
    if (tab !== "Home" || !session.activeOrgId) return;
    let current = true;
    setLoadingInbox(true);
    setNotificationsError(null);
    void createClient()
      .listNotifications({ onlyUnread, limit: inboxLimit })
      .then((result) => {
        if (!current) return;
        setNotifications(result.items);
        setInboxTotal(onlyUnread ? result.unreadCount : result.totalCount);
      })
      .catch(() => {
        if (current) setNotificationsError("Could not refresh notifications.");
      })
      .finally(() => {
        if (current) setLoadingInbox(false);
      });
    return () => {
      current = false;
    };
  }, [
    createClient,
    inboxLimit,
    inboxRevision,
    onlyUnread,
    revision,
    session.activeOrgId,
    tab,
  ]);

  useEffect(() => {
    if (!session.activeOrgId || (tab !== "Activity" && (tab !== "Home" || canManage)))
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
    setLoading(true);
    setError(null);
    try {
      const client = createClient();
      onSelectTrip(await client.getExecutableTrip(today.id), client, checkInStopId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open trip.");
    } finally {
      setLoading(false);
    }
  }

  const currentTrip =
    trip && (trip.status === "approved" || trip.status === "in_progress") ? trip : null;
  const itinerary =
    currentTrip ?? (todayItinerary?.id === today?.id ? todayItinerary : null);
  const nextStop =
    itinerary?.stops.find((stop) => stop.id === itinerary.progress?.nextStopId) ??
    itinerary?.stops.find((stop) => stop.status === "planned");
  const schedule = itinerary?.progress?.rows.find(
    (row) => row.id === nextStop?.id
  )?.schedule;
  const stopCount = itinerary?.stops.length ?? 0;
  const visitedStopCount =
    itinerary?.stops.filter((stop) => stop.status === "visited").length ?? 0;
  const refresh = () => setRevision((value) => value + 1);

  const heading = (
    <View style={styles.header}>
      <WorkspaceHeader
        title={
          tab === "Home"
            ? isAdmin
              ? "Organization overview"
              : canManage
                ? "Operations overview"
                : "Today"
            : tab === "Activity"
              ? "Visit history"
              : tab === "Check In"
                ? "Visits"
                : "More"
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
        action={
          tab === "Home"
            ? { icon: "bell", label: "Open notifications", onPress: onNotifications }
            : undefined
        }
      />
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

  if (tab === "Activity") {
    return (
      <FlatList
        style={styles.page}
        contentContainerStyle={styles.content}
        initialNumToRender={5}
        maxToRenderPerBatch={6}
        windowSize={7}
        data={visits}
        refreshing={loading}
        onRefresh={refresh}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={
          <>
            {heading}
            {queueNotice}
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
          !loading && !error ? (
            <Text style={styles.text}>No visits recorded yet.</Text>
          ) : undefined
        }
        renderItem={({ item }) => (
          <View style={styles.card}>
            <Text style={styles.title}>{visitStatusLabel(item.status)}</Text>
            <Text style={styles.text}>Check-in {formatTimestamp(item.checkedInAt)}</Text>
            <Text style={styles.text}>
              Check-out {formatTimestamp(item.checkedOutAt)}
            </Text>
            {item.notes ? <Text style={styles.text}>{item.notes}</Text> : null}
            <Action
              text={evidenceVisitId === item.id ? "Hide evidence" : "View evidence"}
              onPress={() =>
                setEvidenceVisitId((current) => (current === item.id ? null : item.id))
              }
            />
            {evidenceVisitId === item.id && (
              <VisitHistoryEvidence visitId={item.id} createClient={createClient} />
            )}
          </View>
        )}
      />
    );
  }

  const inbox = tab === "Home" && (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.title}>
        Notifications
      </Text>
      <Action
        light
        text={onlyUnread ? "Show notification history" : "Show unread only"}
        disabled={markingRead}
        onPress={() => {
          setNotifications(null);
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
                onPress={() => onNotificationTrip(item.tripId)}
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
                    .then(() => setInboxRevision((value) => value + 1))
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
          <RefreshControl refreshing={loading} onRefresh={refresh} />
        )
      }
    >
      {heading}
      {inboxFirst && inbox}
      {tab === "Profile" ? (
        <>
          <View style={styles.card}>
            <Text accessibilityRole="header" style={styles.title}>
              Workspace
            </Text>
            <Action text="Visit history" onPress={onActivity} light full />
            <Action text="Notifications" onPress={onNotifications} light full />
            {canManage && (
              <>
                <Action
                  text="Review visits on the web"
                  onPress={() => openWeb("/visits")}
                  light
                  full
                />
                <Action
                  text="Reports on the web"
                  onPress={() => openWeb("/reports")}
                  light
                  full
                />
                <Action
                  text="Stores on the web"
                  onPress={() => openWeb("/stores")}
                  light
                  full
                />
              </>
            )}
            {isAdmin && (
              <>
                <Action
                  text="People and teams on the web"
                  onPress={() => openWeb("/team")}
                  light
                  full
                />
                <Action
                  text="Audit log on the web"
                  onPress={() => openWeb("/audit")}
                  light
                  full
                />
                <Action
                  text="Workspace settings on the web"
                  onPress={() => openWeb("/settings")}
                  light
                  full
                />
              </>
            )}
          </View>
          <View style={styles.card}>
            <Text accessibilityRole="header" style={styles.title}>
              Profile and preferences
            </Text>
            <Text style={styles.title}>{session.user.email}</Text>
            <Text style={styles.text}>
              {membership?.role.replaceAll("_", " ") ?? "Workspace access pending"}
            </Text>
            <Text style={styles.text}>
              Visit location is captured at check-in and when available at checkout.
              Nearby store reminders are optional.
            </Text>
            {preferenceError && (
              <Text accessibilityRole="alert" style={styles.error}>
                {preferenceError}
              </Text>
            )}
            {arrivals === null && !loadingPreferences && (
              <Action
                text="Retry loading settings"
                onPress={() => setPreferenceAttempt((value) => value + 1)}
              />
            )}
            {savingPreference && (
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                Saving settings…
              </Text>
            )}
            <Action
              text={lock.enabled ? "Disable device lock" : "Enable device lock"}
              disabled={savingPreference}
              onPress={() => void updatePreference(lock.toggle)}
            />
            <Action
              text={
                loadingPreferences
                  ? "Loading arrival settings…"
                  : arrivals
                    ? "Turn off arrival reminders"
                    : "Turn on arrival reminders"
              }
              disabled={savingPreference || loadingPreferences || arrivals === null}
              onPress={() =>
                void updatePreference(async () => {
                  const next = !arrivals;
                  await setArrivalsEnabled(next);
                  setArrivals(next);
                })
              }
            />
            {supportsWorkspacePush(session) && (
              <>
                {([true, false] as const).map((enable) => (
                  <Action
                    key={String(enable)}
                    text={
                      enable
                        ? "Enable workspace notifications"
                        : "Disable workspace notifications"
                    }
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
            <Action text="Sign out" onPress={onSignOut} light />
          </View>
        </>
      ) : (
        <>
          {(tab !== "Home" || !canManage) && (
            <>
              <View style={styles.card}>
                <Text style={styles.text}>
                  {tab === "Check In"
                    ? "Visit itinerary"
                    : (itinerary?.status ?? today?.status) === "in_progress"
                      ? "Active trip"
                      : "Today’s route"}
                </Text>
                <View style={styles.tripSummary}>
                  <View style={styles.stopDescription}>
                    <Text accessibilityRole="header" style={styles.tripTitle}>
                      {itinerary?.title ??
                        today?.title ??
                        (loading
                          ? "Finding your trip…"
                          : error
                            ? "Trip unavailable"
                            : "No trip scheduled")}
                    </Text>
                    {stopCount > 0 && (
                      <Text
                        accessibilityRole="progressbar"
                        accessibilityLabel="Stops visited"
                        accessibilityValue={{
                          min: 0,
                          max: stopCount,
                          now: visitedStopCount,
                        }}
                        style={styles.text}
                      >
                        {visitedStopCount} of {stopCount} stops visited
                      </Text>
                    )}
                  </View>
                  {stopCount > 0 && (
                    <RouteProgress visited={visitedStopCount} total={stopCount} />
                  )}
                </View>
                {!nextStop && (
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
                  <Text style={styles.nextLabel}>
                    Next visit · Stop {nextStop.sequenceNumber}
                  </Text>
                  <Text accessibilityRole="header" style={styles.tripTitle}>
                    {nextStop.storeName}
                  </Text>
                  <Text style={styles.text}>
                    {[nextStop.addressLine1, nextStop.city].filter(Boolean).join(", ")}
                  </Text>
                  {schedule && <Text style={styles.text}>{schedule}</Text>}
                  <View style={styles.notificationActions}>
                    {hasStoreCoordinates(nextStop) && (
                      <Action
                        text="Directions"
                        light
                        onPress={() => {
                          void openStoreDirections(nextStop).catch(() =>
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
                </View>
              )}
              {tab === "Home" && queueNotice}
            </>
          )}

          {tab === "Home" && !canManage && itinerary && itinerary.stops.length > 0 && (
            <View style={styles.section}>
              <Text accessibilityRole="header" style={styles.title}>
                Today's stores
              </Text>
              <View style={styles.storeList}>
                {itinerary.stops.map((stop) => (
                  <Pressable
                    key={stop.id}
                    accessibilityRole="button"
                    accessibilityLabel={`View itinerary for ${stop.storeName}`}
                    onPress={() => void openTrip()}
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
                    <NativeIcon name="next" size={18} color={theme.colors.textMuted} />
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {tab === "Home" && canManage && (
            <View style={styles.section}>
              <Text accessibilityRole="header" style={styles.title}>
                {isAdmin ? "Organization activity" : "Team work queue"}
              </Text>
              {metrics ? (
                <View style={[styles.metrics, compactNumbers && styles.metricsList]}>
                  {(isAdmin
                    ? [
                        ["Completed visits", metrics.completedVisits],
                        ["Active trips", metrics.tripsByStatus?.in_progress ?? "—"],
                        ["Exceptions", metrics.exceptionsRequiringAttention],
                        ["Awaiting approval", metrics.tripsAwaitingApproval],
                      ]
                    : [
                        ["Awaiting approval", metrics.tripsAwaitingApproval],
                        ["Exceptions", metrics.exceptionsRequiringAttention],
                        ["Pending visits", metrics.pendingVisits],
                        ["Completed visits", metrics.completedVisits],
                      ]
                  ).map(([label, value]) => (
                    <View
                      key={label}
                      style={[
                        styles.card,
                        styles.metric,
                        compactNumbers && styles.metricRow,
                      ]}
                    >
                      <Text style={styles.metricValue}>{value}</Text>
                      <Text style={[styles.text, compactNumbers && styles.metricLabel]}>
                        {label}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : loadingMetrics ? (
                <ActivityIndicator
                  accessibilityLabel="Loading operations"
                  color={theme.colors.primary}
                />
              ) : (
                <Text style={styles.text}>
                  Team metrics unavailable. Pull to refresh.
                </Text>
              )}
              <Action text="Review approvals" onPress={onApprovals} full />
              <Action
                text={isAdmin ? "Workspace trips" : "Team trips"}
                onPress={onTrips}
                light
                full
              />
              <OperationsReport client={client} revision={revision} admin={isAdmin} />
            </View>
          )}

          {!inboxFirst && inbox}
        </>
      )}
    </ScrollView>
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
    section: { gap: 8 },
    notificationRow: {
      gap: 5,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSubtle,
    },
    notificationUnread: { color: theme.colors.link, fontWeight: "600" },
    notificationActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    tripSummary: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
    nextCard: {
      backgroundColor: theme.colors.primarySoft,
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
    metricsList: { flexDirection: "column" },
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
      borderWidth: 1,
      borderRadius: theme.radii.card,
      padding: 16,
      gap: 8,
    },
  })
);
