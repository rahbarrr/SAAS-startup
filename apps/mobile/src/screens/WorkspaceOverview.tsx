import { arrivalsEnabled, setArrivalsEnabled } from "../services/arrivalNotifications";
import { useDeviceLock } from "../components/DeviceLock";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { WorkspaceTab } from "../components/WorkspaceTabs";
import {
  FieldTrackMobileApiClient,
  type MobileNotification,
  type MobileVisitSummary,
} from "../services/api";
import { MOBILE_THEME as theme } from "../theme";
import type { MobileAuthSession, MobileTrip, MobileTripSummary } from "../types";

export function WorkspaceOverview({
  tab,
  session,
  trip,
  onSelectTrip,
  onTrips,
  onSignOut,
}: {
  tab: Exclude<WorkspaceTab, "Trips">;
  session: MobileAuthSession;
  trip: MobileTrip | null;
  onSelectTrip: (trip: MobileTrip, client: FieldTrackMobileApiClient) => void;
  onTrips: () => void;
  onSignOut: () => void;
}) {
  const lock = useDeviceLock();
  const [arrivals, setArrivals] = useState(false);
  useEffect(() => { if(tab === "Profile") void arrivalsEnabled().then(setArrivals).catch(() => {}); }, [tab]);
  const membership = session.organizations.find(
    (item) => item.organization.id === session.activeOrgId
  );
  const [notifications, setNotifications] = useState<MobileNotification[]>([]);
  const [visits, setVisits] = useState<MobileVisitSummary[]>([]);
  const [today, setToday] = useState<MobileTripSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(tab !== "Profile");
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
    setError(null);
    const client = createClient();
    async function load() {
      try {
        if (tab === "Activity") {
          const result = await client.listVisits(session.user.id);
          if (current) setVisits(result);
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
    if (tab === "Home") {
      void client
        .listNotifications()
        .then((result) => {
          if (current) setNotifications(result.items.filter((item) => !item.isRead));
        })
        .catch(() => {});
    }
    void load();
    return () => {
      current = false;
    };
  }, [createClient, revision, session.activeOrgId, session.user.id, tab]);

  async function openTrip() {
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

  const nextStop = trip?.stops.find((stop) => stop.status === "planned");
  return (
    <View style={styles.page}>
      <Text accessibilityRole="header" style={styles.heading}>
        {tab === "Home" ? "Welcome to FieldTrack" : tab}
      </Text>
      <Text style={styles.text}>
        {membership?.organization.name ?? session.user.email}
      </Text>
      {error && (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {loading && (
        <ActivityIndicator
          color={theme.colors.forest800}
          accessibilityLabel="Loading workspace"
        />
      )}
      {tab === "Home" && notifications.length > 0 && (
        <FlatList
          data={notifications}
          keyExtractor={(item) => item.auditEventId}
          style={{ maxHeight: 220 }}
          renderItem={({ item }) => (
            <View style={styles.card}>
              <Text style={styles.title}>{item.title}</Text>
              <Text style={styles.text}>{item.message}</Text>
              <Pressable
                accessibilityRole="button"
                style={styles.button}
                onPress={() => {
                  void createClient()
                    .markNotificationRead(item.auditEventId)
                    .then(() => {
                      setNotifications((items) =>
                        items.filter((entry) => entry.auditEventId !== item.auditEventId)
                      );
                    })
                    .catch(() =>
                      setError("Could not mark notification as read. Try again.")
                    );
                }}
              >
                <Text style={styles.buttonText}>Mark as read</Text>
              </Pressable>
            </View>
          )}
        />
      )}
      {tab === "Activity" ? (
        <FlatList
          data={visits}
          refreshing={loading}
          onRefresh={() => setRevision((value) => value + 1)}
          keyExtractor={(item) => item.id}
          ListEmptyComponent={
            !loading && !error ? (
              <Text style={styles.text}>No visits yet.</Text>
            ) : undefined
          }
          renderItem={({ item }) => (
            <View style={styles.card}>
              <Text style={styles.title}>{item.status.replaceAll("_", " ")}</Text>
              <Text style={styles.text}>Check-in {formatTime(item.checkedInAt)}</Text>
              <Text style={styles.text}>Check-out {formatTime(item.checkedOutAt)}</Text>
              {item.notes ? <Text style={styles.text}>{item.notes}</Text> : null}
            </View>
          )}
        />
      ) : tab === "Profile" ? (
        <View style={styles.card}>
          <Text style={styles.title}>{session.user.email}</Text>
          <Text style={styles.text}>
            {membership?.role.replaceAll("_", " ") ?? "Workspace access pending"}
          </Text>
          <Text style={styles.text}>
            Live location is shared with authorized workspace staff when you enable
            tracking on an active trip.
          </Text>
          <Action text={lock.enabled ? "Disable device lock" : "Enable device lock"} onPress={() => void lock.toggle().catch(error => setError(error.message))}/>
          <Action text={arrivals ? "Turn off arrival reminders" : "Turn on arrival reminders"} onPress={() => void setArrivalsEnabled(!arrivals).then(() => setArrivals(!arrivals)).catch(error => setError(error.message))}/>
          <Action text="Sign out" onPress={onSignOut} />
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.title}>
            {trip?.title ??
              today?.title ??
              (loading ? "Loading trips" : "No trip scheduled today")}
          </Text>
          {(trip || today) && (
            <Text style={styles.text}>
              {(trip ?? today)?.status.replaceAll("_", " ")}
            </Text>
          )}
          {trip && (
            <Text style={styles.text}>
              {trip.stops.filter((stop) => stop.status === "visited").length} of{" "}
              {trip.stops.length} stops visited
            </Text>
          )}
          {nextStop && <Text style={styles.text}>Next stop · {nextStop.storeName}</Text>}
          <Action
            text={today ? "Open trip" : "Browse trips"}
            disabled={loading}
            onPress={() => void openTrip()}
          />
        </View>
      )}
    </View>
  );
}

function formatTime(value: string | null) {
  return value ? new Date(value).toLocaleString() : "—";
}

function Action({
  text,
  onPress,
  disabled,
}: {
  text: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={styles.button}
    >
      <Text style={styles.buttonText}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 20, gap: 12 },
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
  buttonText: { color: "#fff", fontWeight: "700" },
});
