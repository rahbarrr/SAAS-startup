import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  Alert,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import NetInfo from "@react-native-community/netinfo";
import MapView, { Marker } from "react-native-maps";
import {
  NavigationContainer,
  NavigationIndependentTree,
  type NavigationContainerRefWithCurrent,
} from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { TeamAdminScreen, teamRoleLabels as memberRoles } from "./TeamAdminScreen";
import { StoreEditor } from "./StoreEditor";
import { VisitAction } from "../components/VisitAction";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { NativeIcon } from "../components/NativeIcon";
import {
  FieldTrackMobileApiClient,
  MobileConnectionError,
  MobileRequestError,
  type MobileAssignmentSummary,
  type MobileTeamMember,
  type MobileStoreActivity,
  type RawStoreRecord,
} from "../services/api";
import { hasStoreCoordinates, openStoreDirections } from "../services/directions";
import {
  evictStoreDirectory,
  readStoreDirectory,
  readWorkspaceSnapshot,
  saveWorkspaceSnapshot,
  refreshStoreDirectory,
  type DirectoryScope,
} from "../services/storeDirectoryCache";
import { createThemedStyles } from "../theme";
import { formatTimestamp } from "../services/formatting";
import type { MobileAuthSession, MobileTrip, MobileTripSummary } from "../types";

type Row = RawStoreRecord | MobileTeamMember;
type SelectTrip = (
  trip: MobileTrip,
  client: FieldTrackMobileApiClient,
  stopId: string
) => Promise<void>;
type Props = {
  screen: "Stores" | "Team";
  session: MobileAuthSession;
  scope: DirectoryScope;
  canManage: boolean;
  canManageMembers: boolean;
  openTrip: (tripId: string) => void;
  onSelectTrip?: SelectTrip;
  navigationRef: NavigationContainerRefWithCurrent<DirectoryRoutes>;
};
export type DirectoryRoutes = {
  Directory: undefined;
  Detail: { item: Row };
  EditStore: { store?: RawStoreRecord };
  TeamAdmin: { member?: MobileTeamMember };
};
const Stack = createNativeStackNavigator<DirectoryRoutes>();
export function WorkspaceDirectory(props: Props) {
  const { theme } = useStyles();
  const [directoryRevision, setDirectoryRevision] = useState(0);
  return (
    <NavigationIndependentTree>
      <NavigationContainer ref={props.navigationRef}>
        <Stack.Navigator
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: theme.colors.canvasBg },
          }}
        >
          <Stack.Screen name="Directory">
            {({ navigation }) => (
              <DirectoryList
                {...props}
                open={(item) => navigation.push("Detail", { item })}
                newStore={
                  props.canManage ? () => navigation.push("EditStore", {}) : undefined
                }
                directoryRevision={directoryRevision}
                inviteMember={
                  props.canManageMembers
                    ? () => navigation.push("TeamAdmin", {})
                    : undefined
                }
              />
            )}
          </Stack.Screen>
          <Stack.Screen name="Detail">
            {({ navigation, route }) => {
              const item = route.params.item;
              return (
                <DirectoryDetail
                  item={item}
                  session={props.session}
                  scope={props.scope}
                  openTrip={props.openTrip}
                  onSelectTrip={props.onSelectTrip}
                  goBack={navigation.goBack}
                  editStore={
                    props.canManage && "city" in item
                      ? () => navigation.push("EditStore", { store: item })
                      : undefined
                  }
                  editMember={
                    props.canManageMembers &&
                    "role" in item &&
                    item.userId !== props.session.user.id
                      ? () => navigation.push("TeamAdmin", { member: item })
                      : undefined
                  }
                />
              );
            }}
          </Stack.Screen>
          {props.canManage && props.screen === "Stores" && (
            <Stack.Screen name="EditStore">
              {({ navigation, route }) => (
                <StoreEditor
                  store={route.params.store}
                  session={props.session}
                  onBack={navigation.goBack}
                  onSave={async (store) => {
                    await evictStoreDirectory(props.scope).catch(() => {});
                    setDirectoryRevision((value) => value + 1);
                    if (!navigation.isFocused()) return;
                    if (route.params.store) navigation.popTo("Detail", { item: store });
                    else navigation.replace("Detail", { item: store });
                  }}
                />
              )}
            </Stack.Screen>
          )}
          {props.canManageMembers && props.screen === "Team" && (
            <Stack.Screen name="TeamAdmin">
              {({ navigation, route }) => (
                <TeamAdminScreen
                  session={props.session}
                  member={route.params.member}
                  onBack={navigation.goBack}
                  onSaved={async (member) => {
                    await saveWorkspaceSnapshot(props.scope, "team", null).catch(
                      () => {}
                    );
                    setDirectoryRevision((value) => value + 1);
                    if (navigation.isFocused())
                      navigation.popTo("Detail", { item: member });
                  }}
                />
              )}
            </Stack.Screen>
          )}
        </Stack.Navigator>
      </NavigationContainer>
    </NavigationIndependentTree>
  );
}
function DirectoryDetail({
  item,
  session,
  scope,
  openTrip,
  onSelectTrip,
  goBack,
  editStore,
  editMember,
}: {
  item: Row;
  session: MobileAuthSession;
  scope: DirectoryScope;
  openTrip: (tripId: string) => void;
  onSelectTrip?: SelectTrip;
  goBack: () => void;
  editStore?: () => void;
  editMember?: () => void;
}) {
  const { styles, theme } = useStyles();
  const store = "city" in item ? item : null;
  const client = useMemo(
    () =>
      new FieldTrackMobileApiClient({
        orgId: session.activeOrgId ?? "",
        baseUrl: session.baseUrl,
        authToken: session.accessToken,
      }),
    [session.activeOrgId, session.baseUrl, session.accessToken]
  );

  return (
    <ScrollView
      style={{ backgroundColor: theme.colors.canvasBg }}
      contentContainerStyle={styles.page}
    >
      <WorkspaceHeader
        title={
          store?.name ??
          ("role" in item && item.userId === session.user.id
            ? "Your profile"
            : "fullName" in item && item.fullName
              ? item.fullName
              : "Team member")
        }
        context={store ? "Store directory" : "Team directory"}
        onBack={goBack}
        backLabel={store ? "Back to Stores" : "Back to Team"}
      />
      {store ? (
        <>
          {editStore && <VisitAction title="Edit store" onPress={editStore} />}
          {hasStoreCoordinates(store) &&
            (Platform.OS !== "android" ||
              process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY) && (
              <MapView
                key={`${store.latitude}:${store.longitude}`}
                accessibilityLabel={`Location of ${store.name}`}
                style={styles.locationMap}
                initialRegion={{
                  latitude: store.latitude,
                  longitude: store.longitude,
                  latitudeDelta: 0.006,
                  longitudeDelta: 0.006,
                }}
                scrollEnabled={false}
                zoomEnabled={false}
                pitchEnabled={false}
                rotateEnabled={false}
                userInterfaceStyle={theme.dark ? "dark" : "light"}
              >
                <Marker
                  coordinate={{ latitude: store.latitude, longitude: store.longitude }}
                  title={store.name}
                />
              </MapView>
            )}
          {hasStoreCoordinates(store) ? (
            <Pressable
              style={styles.row}
              accessibilityRole="button"
              android_ripple={{ color: theme.colors.primarySoft }}
              onPress={() =>
                void openStoreDirections(store).catch(() =>
                  Alert.alert("Could not open directions")
                )
              }
            >
              <NativeIcon name="visits" color={theme.colors.link} />
              <View style={styles.description}>
                <Text style={styles.title}>Directions</Text>
                <Text style={styles.support}>
                  {[store.addressLine1, store.city, store.region]
                    .filter(Boolean)
                    .join(", ")}
                </Text>
              </View>
              <NativeIcon name="next" color={theme.colors.textSecondary} size={18} />
            </Pressable>
          ) : (
            <View style={styles.field}>
              <Text accessibilityRole="header" style={styles.title}>
                Location
              </Text>
              <Text style={styles.body}>
                {[store.addressLine1, store.city, store.region]
                  .filter(Boolean)
                  .join(", ")}
              </Text>
            </View>
          )}
        </>
      ) : (
        "role" in item && (
          <View style={styles.field}>
            <Text style={styles.body}>
              {memberRoles[item.role]} · {item.status}
            </Text>
            {editMember && (
              <VisitAction title="Edit member access" onPress={editMember} />
            )}
          </View>
        )
      )}
      {store ? (
        <>
          <DirectoryActivity
            client={client}
            scope={scope}
            openTrip={openTrip}
            storeId={store.id}
            kind="scheduled"
            checkIn={onSelectTrip ? { userId: session.user.id, onSelectTrip } : undefined}
          />
          <DirectoryActivity
            client={client}
            scope={scope}
            openTrip={openTrip}
            storeId={store.id}
            kind="history"
          />
        </>
      ) : (
        "role" in item && (
          <DirectoryActivity
            client={client}
            scope={scope}
            openTrip={openTrip}
            ownerId={item.userId}
            kind="routes"
          />
        )
      )}
    </ScrollView>
  );
}

type ActivityProps = {
  client: FieldTrackMobileApiClient;
  scope: DirectoryScope;
  openTrip: (tripId: string) => void;
} & (
  | { kind: "scheduled"; storeId: string; checkIn?: { userId: string; onSelectTrip: SelectTrip } }
  | { kind: "history"; storeId: string }
  | { kind: "routes"; ownerId: string }
);

function DirectoryActivity(props: ActivityProps) {
  const { client, scope, kind, openTrip } = props;
  const ownerId = "ownerId" in props ? props.ownerId : undefined;
  const storeId = "storeId" in props ? props.storeId : undefined;
  const key = `activity:${kind}:${ownerId ?? storeId}`;
  const title =
    kind === "routes"
      ? "Assigned routes"
      : kind === "history"
        ? "Visit history"
        : "Scheduled visits";
  const { styles, theme } = useStyles();
  const { fontScale } = useWindowDimensions();
  const [page, setPage] = useState<{
    items: (MobileStoreActivity | MobileTripSummary)[];
    nextCursor: string | null;
    assignmentSummary?: MobileAssignmentSummary;
  } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [cursor, setCursor] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const assignmentSummary = kind === "routes" ? page?.assignmentSummary : undefined;

  useEffect(() => {
    let connected: boolean | null = null;
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setCursor(undefined);
        setRefresh((value) => value + 1);
      }
    });
    const network = NetInfo.addEventListener((state) => {
      if (connected === false && state.isConnected) {
        setCursor(undefined);
        setRefresh((value) => value + 1);
      }
      connected = state.isConnected;
    });
    return () => {
      appState.remove();
      network();
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    async function load() {
      if (!cursor) {
        const cached = await readWorkspaceSnapshot<NonNullable<typeof page>>(
          scope,
          key
        ).catch(() => null);
        if (!active) return;
        if (cached) setPage(cached);
      }
      let next;
      if (kind === "routes") {
        next = await client.listTripsPage({
          ownerUserId: ownerId,
          limit: 30,
          cursor,
          includeAssignmentSummary: !cursor,
        });
      } else {
        if (!storeId) return;
        const result = await client.getStoreActivity(storeId, kind, Number(cursor ?? 0));
        next = { items: result.items, nextCursor: result.nextOffset?.toString() ?? null };
      }
      if (!active) return;
      setPage((previous) =>
        cursor && previous ? { ...previous, ...next, items: [...previous.items, ...next.items] } : next
      );
      if (!cursor) void saveWorkspaceSnapshot(scope, key, next).catch(() => {});
    }
    void load()
      .catch((cause: unknown) => {
        if (!active) return;
        if (
          cause instanceof MobileRequestError &&
          [401, 403, 404].includes(cause.status)
        ) {
          setPage(null);
          void saveWorkspaceSnapshot(scope, key, null).catch(() => {});
        }
        setError(
          cause instanceof MobileConnectionError
            ? "You’re offline. Reconnect to refresh."
            : "Could not load activity."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, scope, key, kind, ownerId, storeId, cursor, refresh]);

  return (
    <View style={styles.activitySection}>
      {assignmentSummary && (
        <View style={[styles.assignmentMetrics, fontScale > 1.35 && styles.assignmentMetricsStacked]}>
          <View
            style={styles.assignmentMetric}
            accessible
            accessibilityLabel={`${assignmentSummary.assignedStops} assigned ${assignmentSummary.assignedStops === 1 ? "stop" : "stops"}`}
          >
            <Text style={styles.assignmentValue}>{assignmentSummary.assignedStops}</Text>
            <Text style={styles.support}>Assigned stops</Text>
          </View>
          <View
            style={styles.assignmentMetric}
            accessible
            accessibilityLabel={`${assignmentSummary.activeRoutes} active ${assignmentSummary.activeRoutes === 1 ? "route" : "routes"}`}
          >
            <Text style={styles.assignmentValue}>{assignmentSummary.activeRoutes}</Text>
            <Text style={styles.support}>Active routes</Text>
          </View>
        </View>
      )}
      {kind === "routes" && loading && !page && (
        <View
          accessible
          accessibilityLabel="Loading assignment counts"
          accessibilityState={{ busy: true }}
          style={[styles.assignmentMetrics, fontScale > 1.35 && styles.assignmentMetricsStacked]}
        >
          <View style={styles.assignmentPlaceholder} />
          <View style={styles.assignmentPlaceholder} />
        </View>
      )}
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {loading && !page && (
        <View
          accessible
          accessibilityLabel={`Loading ${title.toLowerCase()}`}
          accessibilityState={{ busy: true }}
        >
          {[0, 1].map((row) => (
            <View key={row} style={styles.skeleton} />
          ))}
        </View>
      )}
      {page?.items.map((row, index) => {
        const visit = "tripId" in row ? row : null;
        const time = visit
          ? (visit.checkedOutAt ?? visit.checkedInAt ?? visit.plannedAt)
          : null;
        const minutes =
          visit?.checkedInAt && visit.checkedOutAt
            ? Math.max(
                0,
                Math.round(
                  (Date.parse(visit.checkedOutAt) - Date.parse(visit.checkedInAt)) /
                    60_000
                )
              )
            : null;
        return (
          <Fragment key={row.id}>
            <Pressable
              style={styles.row}
              accessibilityRole="button"
              android_ripple={{ color: theme.colors.primarySoft }}
              onPress={() => openTrip("tripId" in row ? row.tripId : row.id)}
            >
              <NativeIcon
                name={
                  kind === "history" ? "history" : kind === "routes" ? "trips" : "visits"
                }
                color={theme.colors.link}
              />
              <View style={styles.description}>
                <Text style={styles.title}>{row.title}</Text>
                <Text style={styles.support}>
                  {time ? formatTimestamp(time) : row.startDate}
                  {"status" in row ? ` · ${row.status.replaceAll("_", " ")}` : ""}
                  {minutes !== null && Number.isFinite(minutes) ? ` · ${minutes} min` : ""}
                </Text>
              </View>
              <NativeIcon name="next" color={theme.colors.textSecondary} size={18} />
            </Pressable>
            {index === 0 && props.kind === "scheduled" && props.checkIn && visit && (
              <ScheduledVisitCheckIn
                client={client}
                visit={visit}
                storeId={props.storeId}
                userId={props.checkIn.userId}
                onSelectTrip={props.checkIn.onSelectTrip}
                disabled={loading || error !== null}
              />
            )}
          </Fragment>
        );
      })}
      {!error && !loading && page?.items.length === 0 && (
        <Text style={styles.support}>
          {kind === "history"
            ? "No completed visits."
            : kind === "scheduled"
              ? "No scheduled visits."
              : "No assigned routes."}
        </Text>
      )}
      {error && (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.support}>
            {error}
          </Text>
          <VisitAction title="Retry" onPress={() => setRefresh((value) => value + 1)} />
        </>
      )}
      {page?.nextCursor != null && !loading && !error && (
        <VisitAction
          title="Load more"
          onPress={() => setCursor(page.nextCursor ?? undefined)}
        />
      )}
    </View>
  );
}

function ScheduledVisitCheckIn({ client, visit, storeId, userId, onSelectTrip, disabled }: {
  client: FieldTrackMobileApiClient;
  visit: MobileStoreActivity;
  storeId: string;
  userId: string;
  onSelectTrip: SelectTrip;
  disabled: boolean;
}) {
  const { styles } = useStyles();
  const [opening, setOpening] = useState(false);
  const [message, setMessage] = useState<string>();
  const request = useRef<symbol | null>(null);
  useEffect(() => () => { request.current = null; }, []);

  async function open() {
    if (request.current) return;
    const current = Symbol();
    request.current = current;
    setOpening(true);
    setMessage(undefined);
    try {
      const trip = await client.getExecutableTrip(visit.tripId);
      if (request.current !== current) return;
      const assignedStop = trip.stops.find((stop) => stop.id === visit.id);
      if (
        trip.orgId !== client.getOrgId() || trip.ownerUserId !== userId ||
        trip.status === "completed" || assignedStop?.storeId !== storeId ||
        assignedStop.status !== "planned"
      ) {
        setMessage("This visit is no longer available for check-in.");
        return;
      }
      await onSelectTrip(trip, client, visit.id);
    } catch {
      if (request.current === current) {
        setMessage("Could not open check-in. Refresh the visit and try again.");
      }
    } finally {
      if (request.current === current) {
        request.current = null;
        setOpening(false);
      }
    }
  }

  return (
    <View style={styles.checkInAction}>
      <VisitAction
        title={opening ? "Opening check-in…" : "Check in"}
        primary
        disabled={disabled || opening}
        onPress={() => void open()}
      />
      {message && (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {message}
        </Text>
      )}
    </View>
  );
}

function DirectoryList({
  screen,
  session,
  scope,
  open,
  newStore,
  inviteMember,
  directoryRevision,
}: Props & {
  open: (item: Row) => void;
  newStore?: () => void;
  inviteMember?: () => void;
  directoryRevision: number;
}) {
  const { styles, theme } = useStyles();
  const [rows, setRows] = useState<Row[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const query = search.trim();
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revision, refresh] = useState(0);
  const page = useRef<AbortController | null>(null);
  useEffect(() => {
    let connected: boolean | null = null;
    const foreground = AppState.addEventListener("change", (value) => {
      if (value === "active") refresh((v) => v + 1);
    });
    const unsubscribe = NetInfo.addEventListener((state) => {
      if (connected === false && state.isConnected) refresh((v) => v + 1);
      connected = state.isConnected;
    });
    return () => {
      foreground.remove();
      unsubscribe();
    };
  }, []);
  const client = useMemo(
    () =>
      new FieldTrackMobileApiClient({
        orgId: session.activeOrgId ?? "",
        baseUrl: session.baseUrl,
        authToken: session.accessToken,
      }),
    [session.activeOrgId, session.baseUrl, session.accessToken]
  );

  useEffect(() => {
    const request = new AbortController();
    page.current?.abort();
    page.current = null;
    const cacheable = !query;
    if (query) setRows([]);
    setCursor(null);
    setLoading(true);
    setError(null);
    setStale(false);
    const load = async () => {
      if (cacheable) {
        const snapshot = await (
          screen === "Stores"
            ? readStoreDirectory(scope)
            : readWorkspaceSnapshot<{ items: MobileTeamMember[] }>(scope, "team")
        ).catch(() => null);
        if (request.signal.aborted) return;
        if (snapshot) {
          setRows(snapshot.items);
          setStale(true);
        }
      }
      try {
        const result =
          screen === "Team"
            ? await client.listTeamPage(undefined, request.signal, { search: query })
            : cacheable
              ? await refreshStoreDirectory(scope, client)
              : await client.listStoresPage(undefined, 30, query, request.signal);
        if (request.signal.aborted) return;
        setRows(result.items);
        if (screen === "Team" && cacheable)
          void saveWorkspaceSnapshot(scope, "team", result).catch(() => {});
        setCursor(result.nextCursor);
        setStale(false);
      } catch (cause) {
        if (request.signal.aborted) return;
        if (
          cause instanceof MobileRequestError &&
          (cause.status === 401 || cause.status === 403)
        ) {
          setRows([]);
          setStale(false);
          if (cacheable)
            void (
              screen === "Stores"
                ? evictStoreDirectory(scope)
                : saveWorkspaceSnapshot(scope, "team", null)
            ).catch(() => {});
        }
        setError(
          cause instanceof MobileConnectionError
            ? "You’re offline. Reconnect to refresh this directory."
            : "Could not load the directory. Try again."
        );
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    };
    const delay = setTimeout(() => void load(), query ? 250 : 0);
    return () => {
      clearTimeout(delay);
      request.abort();
      page.current?.abort();
      page.current = null;
    };
  }, [client, query, revision, scope, screen, directoryRevision]);

  async function loadMore() {
    if (loading || !cursor || page.current) return;
    const request = new AbortController();
    page.current = request;
    setLoading(true);
    try {
      const result =
        screen === "Team"
          ? await client.listTeamPage(cursor, request.signal, { search: query })
          : await client.listStoresPage(cursor, 30, query, request.signal);
      if (request.signal.aborted) return;
      setRows((current) => [
        ...new Map([...current, ...result.items].map((item) => [item.id, item])).values(),
      ]);
      setCursor(result.nextCursor);
      setError(null);
    } catch {
      if (!request.signal.aborted) setError("Could not load the next page.");
    } finally {
      if (page.current === request) {
        page.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <FlatList
      data={rows}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      initialNumToRender={8}
      refreshing={loading && rows.length > 0}
      onRefresh={() => refresh((current) => current + 1)}
      ListHeaderComponent={
        <View style={styles.header}>
          <WorkspaceHeader title={screen} />
          {screen === "Stores" && newStore && (
            <VisitAction title="Add store" onPress={newStore} />
          )}
          {screen === "Team" && inviteMember && (
            <VisitAction title="Invite team member" onPress={inviteMember} />
          )}
          <TextInput
            accessibilityLabel={
              screen === "Stores" ? "Search store directory" : "Search team directory"
            }
            placeholder={
              screen === "Stores"
                ? "Search by name, city or region"
                : "Search team members"
            }
            placeholderTextColor={theme.colors.textMuted}
            value={search}
            onChangeText={setSearch}
            style={styles.search}
            maxLength={120}
            returnKeyType="search"
            autoCorrect={false}
          />
          {stale && (
            <Text style={styles.support} accessibilityLiveRegion="polite">
              {screen === "Stores"
                ? "Showing last saved stores"
                : "Showing last saved team members"}
            </Text>
          )}
          {error && (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          )}
          {error && (
            <VisitAction
              title="Retry"
              onPress={() => refresh((current) => current + 1)}
            />
          )}
        </View>
      }
      renderItem={({ item }) =>
        "city" in item ? (
          <Pressable
            onPress={() => open(item)}
            accessibilityRole="button"
            android_ripple={{ color: theme.colors.primarySoft }}
            style={styles.row}
          >
            <NativeIcon name="store" color={theme.colors.link} size={20} />
            <View style={styles.description}>
              <Text style={styles.title}>{item.name}</Text>
              <Text style={styles.support}>
                {[item.addressLine1, item.city].filter(Boolean).join(" · ")}
              </Text>
            </View>
            <NativeIcon name="next" color={theme.colors.textSecondary} size={18} />
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => open(item)}
            style={styles.row}
          >
            <NativeIcon name="profile" color={theme.colors.link} size={20} />
            <View style={styles.description}>
              <Text style={styles.title}>
                {item.userId === session.user.id
                  ? "You"
                  : item.fullName || memberRoles[item.role]}
              </Text>
              <Text style={styles.support}>
                {item.status === "active"
                  ? "Active"
                  : item.status === "invited"
                    ? "Invited"
                    : "Deactivated"}{" "}
                · {item.fullName ? memberRoles[item.role] : item.userId.slice(0, 8)}
              </Text>
            </View>
          </Pressable>
        )
      }
      ListEmptyComponent={
        loading ? (
          <View
            accessibilityLabel="Loading directory"
            accessibilityState={{ busy: true }}
            accessible
          >
            {[1, 2, 3, 4, 5].map((item) => (
              <View key={item} style={styles.skeleton} />
            ))}
          </View>
        ) : error ? undefined : (
          <Text style={styles.support}>
            {query
              ? "No matching stores."
              : screen === "Team"
                ? "No members in your scope."
                : "No stores in this workspace yet."}
          </Text>
        )
      }
      ListFooterComponent={
        cursor && !stale ? (
          <VisitAction
            title={loading ? "Loading…" : "Load more"}
            disabled={loading}
            onPress={() => void loadMore()}
          />
        ) : undefined
      }
    />
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    page: {
      paddingHorizontal: 16,
      paddingBottom: 24,
      width: "100%",
      maxWidth: 760,
      alignSelf: "center",
    },
    header: { paddingBottom: 12, gap: 8 },
    field: { gap: 4 },
    activitySection: { marginTop: 16, gap: 4 },
    checkInAction: { alignSelf: "flex-start", gap: 4, marginTop: 8 },
    assignmentMetrics: {
      flexDirection: "row",
      gap: 12,
      paddingVertical: 10,
      marginBottom: 8,
      borderColor: theme.colors.borderSubtle,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    assignmentMetricsStacked: { flexDirection: "column" },
    assignmentMetric: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 },
    assignmentValue: { color: theme.colors.textPrimary, fontSize: 24, fontWeight: "700", fontVariant: ["tabular-nums"] },
    assignmentPlaceholder: { height: 42, width: 96, backgroundColor: theme.colors.primarySoft, borderRadius: theme.radii.input },
    locationMap: { height: 144, borderRadius: theme.radii.input, marginTop: 10 },
    search: {
      minHeight: 48,
      color: theme.colors.textPrimary,
      backgroundColor: theme.colors.surfaceCard,
      fontSize: 15,
      borderColor: theme.colors.borderStrong,
      borderWidth: 1,
      borderRadius: theme.radii.input,
      paddingHorizontal: 12,
    },
    row: {
      minHeight: 60,
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 8,
      gap: 12,
      borderBottomColor: theme.colors.borderSubtle,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    description: { flex: 1, gap: 4 },
    title: { color: theme.colors.textPrimary, fontWeight: "600", fontSize: 15 },
    support: { color: theme.colors.textSecondary, fontSize: 14 },
    body: { color: theme.colors.textPrimary, fontSize: 16 },
    error: { color: theme.colors.dangerText, fontSize: 14 },
    skeleton: {
      height: 32,
      width: "78%",
      backgroundColor: theme.colors.primarySoft,
      borderRadius: theme.radii.input,
      marginBottom: 12,
    },
  })
);
