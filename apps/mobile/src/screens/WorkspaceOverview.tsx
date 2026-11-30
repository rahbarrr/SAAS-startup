import { setWorkspacePush, supportsWorkspacePush } from "../services/workspacePush";
import { arrivalsEnabled, setArrivalsEnabled } from "../services/arrivalNotifications";
import { useDeviceLock } from "../components/DeviceLock";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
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
import { MOBILE_THEME as theme } from "../theme";
import type { MobileAuthSession, MobileTrip, MobileTripSummary } from "../types";

export function WorkspaceOverview({
  tab,
  session,
  trip,
  onSelectTrip,
  onTrips,
  onNotificationTrip,
  onSignOut,
  onResumeTrip,
}: {
  tab: Exclude<WorkspaceTab, "Trips">;
  session: MobileAuthSession;
  trip: MobileTrip | null;
  onSelectTrip: (trip: MobileTrip, client: FieldTrackMobileApiClient) => void;
  onTrips: () => void;
  onNotificationTrip: (tripId: string) => void;
  onSignOut: () => void;
  onResumeTrip: () => void;
}) {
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
    (item) => item.organization.id === session.activeOrgId
  );
  const canManage = membership?.role === "manager" || membership?.role === "admin";
  const [loadingMetrics, setLoadingMetrics] = useState(tab === "Home" && canManage);
  const [metrics, setMetrics] = useState<MobileDashboardMetrics | null>(null);
  const [onlyUnread, setOnlyUnread] = useState(true);
  const [inboxLimit, setInboxLimit] = useState(5);
  const [inboxTotal, setInboxTotal] = useState(0);
  const [inboxRevision, setInboxRevision] = useState(0);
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
    const client = createClient();
    async function load() {
      try {
        if (tab === "Activity") {
          const page = await client.listVisitsPage(session.user.id);
          if (current) {
            setVisits(page.items);
            setVisitCursor(page.nextCursor);
          }
        } else {
          const now = new Date();
          const date = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
            .toISOString()
            .slice(0, 10);
          const trips = await client.listTrips({ ownerUserId: session.user.id });
          if (current)
            setToday(
              trips.find((item) => item.status === "in_progress") ??
                trips.find(
                  (item) =>
                    item.status === "approved" &&
                    item.startDate <= date &&
                    item.endDate >= date
                ) ??
                null
            );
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
  }, [canManage, createClient, revision, session.activeOrgId, session.user.id, tab]);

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
    if (tab !== "Activity") return;
    let current = true;
    let generation = 0;
    const scope = outboxScope(createClient(), session.user.id);
    async function readQueue() {
      const request = ++generation;
      try {
        const rows = await listVisitOperations(scope);
        if (current && request === generation) {
          setQueued({ count: rows.length, blocked: Boolean(rows[0]?.failure) });
        }
      } catch {
        if (current && request === generation) setQueued(null);
      }
    }
    const unsubscribe = subscribeToVisitOutbox((completedTripId) => {
      void readQueue();
      if (completedTripId) setRevision((value) => value + 1);
    });
    void readQueue();
    return () => {
      current = false;
      unsubscribe();
    };
  }, [createClient, revision, session.user.id, tab]);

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

  async function openTrip() {
    if (trip && (trip.status === "approved" || trip.status === "in_progress")) {
      return onResumeTrip();
    }
    if (!today) return onTrips();
    setLoading(true);
    setError(null);
    try {
      const client = createClient();
      onSelectTrip(await client.getExecutableTrip(today.id), client);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open trip.");
    } finally {
      setLoading(false);
    }
  }

  const currentTrip =
    trip && (trip.status === "approved" || trip.status === "in_progress") ? trip : null;
  const nextStop = currentTrip?.stops.find((stop) => stop.status === "planned");
  const refresh = () => setRevision((value) => value + 1);

  const heading = (
    <View style={styles.header}>
      <Text style={styles.text}>
        {membership?.organization.name ?? session.user.email}
      </Text>
      <Text accessibilityRole="header" style={styles.heading}>
        {tab === "Home" ? "Field dashboard" : tab}
      </Text>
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

  if (tab === "Activity") {
    return (
      <FlatList
        style={styles.page}
        contentContainerStyle={styles.content}
        data={visits}
        refreshing={loading}
        onRefresh={refresh}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={
          <>
            {heading}
            {queued && queued.count > 0 && (
              <View style={styles.card} accessibilityLiveRegion="polite">
                <Text style={styles.title}>
                  {queued.blocked ? "Visit sync needs attention" : "Waiting to sync"}
                </Text>
                <Text style={styles.text}>
                  {queued.count} {queued.count === 1 ? "action is" : "actions are"} saved
                  on this device.
                </Text>
                {queued.blocked && <Action text="Go to trips" onPress={onTrips} />}
              </View>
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
          !loading && !error ? (
            <Text style={styles.text}>No visits recorded yet.</Text>
          ) : undefined
        }
        renderItem={({ item }) => (
          <View style={styles.card}>
            <Text style={styles.title}>{visitStatusLabel(item.status)}</Text>
            <Text style={styles.text}>Check-in {formatTime(item.checkedInAt)}</Text>
            <Text style={styles.text}>Check-out {formatTime(item.checkedOutAt)}</Text>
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
      {tab === "Profile" ? (
        <View style={styles.card}>
          <Text style={styles.title}>{session.user.email}</Text>
          <Text style={styles.text}>
            {membership?.role.replaceAll("_", " ") ?? "Workspace access pending"}
          </Text>
          <Text style={styles.text}>
            Live location is shared with authorized workspace staff when you enable
            tracking on an active trip.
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
                <Action key={String(enable)}
                  text={enable ? "Enable workspace notifications" : "Disable workspace notifications"}
                  disabled={savingPreference}
                  onPress={() => void updatePreference(async () => {
                    setPushStatus("");
                    await setWorkspacePush(session, enable);
                    setPushStatus(enable ? "Workspace notifications enabled." : "Workspace notifications disabled.");
                  })}
                />
              ))}
              {pushStatus ? <Text accessibilityLiveRegion="polite">{pushStatus}</Text> : null}
            </>
          )}
          <Action text="Sign out" onPress={onSignOut} />
        </View>
      ) : (
        <>
          <View style={styles.tripCard}>
            <Text style={styles.tripLabel}>
              {tab === "Check In" ? "Visit itinerary" : "Today’s route"}
            </Text>
            <Text accessibilityRole="header" style={styles.tripTitle}>
              {currentTrip?.title ??
                today?.title ??
                (loading
                  ? "Finding your trip…"
                  : error
                    ? "Trip unavailable"
                    : "No trip scheduled")}
            </Text>
            {currentTrip && (
              <Text style={styles.tripLabel}>
                {currentTrip.stops.filter((stop) => stop.status === "visited").length} of{" "}
                {currentTrip.stops.length} stops visited
              </Text>
            )}
            {nextStop && (
              <Text style={styles.tripLabel}>Next stop · {nextStop.storeName}</Text>
            )}
            <Action
              text={currentTrip ? "Resume trip" : today ? "Open trip" : "Browse trips"}
              disabled={loading && !currentTrip}
              onPress={() => void openTrip()}
              light
            />
          </View>

          {tab === "Home" && canManage && (
            <View style={styles.section}>
              <Text accessibilityRole="header" style={styles.title}>
                Team operations
              </Text>
              {metrics ? (
                <View style={styles.metrics}>
                  {[
                    ["Awaiting approval", metrics.tripsAwaitingApproval],
                    ["Completed visits", metrics.completedVisits],
                    ["Pending visits", metrics.pendingVisits],
                    ["Exceptions", metrics.exceptionsRequiringAttention],
                  ].map(([label, value]) => (
                    <View key={label} style={[styles.card, styles.metric]}>
                      <Text style={styles.metricValue}>{value}</Text>
                      <Text style={styles.text}>{label}</Text>
                    </View>
                  ))}
                </View>
              ) : loadingMetrics ? (
                <ActivityIndicator
                  accessibilityLabel="Loading team operations"
                  color={theme.colors.forest800}
                />
              ) : (
                <Text style={styles.text}>
                  Team metrics unavailable. Pull to refresh.
                </Text>
              )}
            </View>
          )}

          {tab === "Home" && (
            <View style={styles.section}>
              <Text accessibilityRole="header" style={styles.title}>
                {onlyUnread ? "Unread notifications" : "Notification history"}
              </Text>
              <Action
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
                  color={theme.colors.forest800}
                />
              )}
              {!loadingInbox && !notificationsError && notifications?.length === 0 && (
                <Text style={styles.text}>
                  {onlyUnread ? "You’re caught up." : "No notifications yet."}
                </Text>
              )}
              {notifications?.map((item) => (
                <View key={item.auditEventId} style={styles.card}>
                  <Text style={styles.title}>{item.title}</Text>
                  <Text style={styles.text}>{item.message}</Text>
                  {item.tripId && (
                    <Action
                      text="View trip"
                      onPress={() => onNotificationTrip(item.tripId)}
                    />
                  )}
                  {item.isRead ? (
                    <Text style={styles.text}>Read</Text>
                  ) : (
                    <Action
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
          )}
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

function formatTime(value: string | null) {
  return value ? new Date(value).toLocaleString() : "—";
}

function VisitHistoryEvidence({
  visitId,
  createClient,
}: {
  visitId: string;
  createClient: () => FieldTrackMobileApiClient;
}) {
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
            color={theme.colors.forest800}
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
}: {
  text: string;
  onPress: () => void;
  disabled?: boolean;
  light?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.button,
        light && styles.lightButton,
        (pressed || disabled) && styles.dimmed,
      ]}
    >
      <Text style={[styles.buttonText, light && styles.lightButtonText]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: 16, gap: 16, width: "100%", maxWidth: 720, alignSelf: "center" },
  header: { gap: 4, paddingVertical: 8 },
  section: { gap: 8 },
  tripCard: {
    backgroundColor: theme.colors.forest950,
    padding: 20,
    borderRadius: theme.radii.hero,
    gap: 12,
  },
  tripTitle: { color: theme.colors.ivory, fontSize: 24, fontWeight: "800" },
  tripLabel: { color: theme.colors.ivory, fontSize: 15 },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  metric: { flexGrow: 1, flexBasis: "45%", marginBottom: 0 },
  metricValue: { fontSize: 24, fontWeight: "800", color: theme.colors.forest950 },
  heading: { color: theme.colors.forest950, fontSize: 28, fontWeight: "800" },
  title: { color: theme.colors.forest950, fontSize: 18, fontWeight: "700" },
  text: { color: theme.colors.textSecondary, fontSize: 15 },
  error: { color: theme.colors.dangerText },
  card: {
    backgroundColor: theme.colors.surfaceCard,
    borderColor: theme.colors.borderSubtle,
    borderWidth: 1,
    borderRadius: theme.radii.card,
    padding: 16,
    gap: 8,
    marginBottom: 10,
  },
  button: {
    backgroundColor: theme.colors.forest800,
    paddingHorizontal: 16,
    minHeight: 48,
    justifyContent: "center",
    alignSelf: "flex-start",
    borderRadius: 10,
  },
  lightButton: { backgroundColor: theme.colors.ivory },
  lightButtonText: { color: theme.colors.forest950 },
  dimmed: { opacity: 0.7 },
  buttonText: { color: "#fff", fontWeight: "700" },
});
