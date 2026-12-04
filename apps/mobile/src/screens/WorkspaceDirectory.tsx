import { useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  Alert,
  FlatList,
  Linking,
  Pressable,
  StyleSheet,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import NetInfo from "@react-native-community/netinfo";
import { NavigationContainer, NavigationIndependentTree, type NavigationContainerRefWithCurrent } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { VisitAction } from "../components/VisitAction";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { NativeIcon } from "../components/NativeIcon";
import {
  FieldTrackMobileApiClient,
  MobileConnectionError,
  MobileRequestError,
  type MobileTeamMember,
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
import type { MobileAuthSession, MobileTripSummary } from "../types";

type Row = RawStoreRecord | MobileTeamMember;
const memberRoles = {
  admin: "Administrator",
  manager: "Manager",
  field_employee: "Field employee",
};

type Props = {
  screen: "Stores" | "Team";
  session: MobileAuthSession;
  scope: DirectoryScope;
  canManage: boolean;
  navigationRef: NavigationContainerRefWithCurrent<DirectoryRoutes>;
};
export type DirectoryRoutes = {
  Directory: undefined;
  Detail: { item: Row };
};
const Stack = createNativeStackNavigator<DirectoryRoutes>();
export function WorkspaceDirectory(props: Props) {
  const { theme, styles } = useStyles();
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
              />
            )}
          </Stack.Screen>
          <Stack.Screen name="Detail">
            {({ navigation, route }) => {
              const item = route.params.item;
              return <DirectoryDetail item={item} session={props.session} goBack={navigation.goBack} />;

            }}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </NavigationIndependentTree>
  );
}
function DirectoryDetail({ item, session, goBack }: {
  item: Row;
  session: MobileAuthSession;
  goBack: () => void;
}) {
  const { styles, theme } = useStyles();
  const [result, setResult] = useState<{
    routes: MobileTripSummary[];
    visits: { id: string; label: string; time?: string | null; visited: boolean }[];
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const store = "city" in item ? item : null;
  useEffect(() => {
    let active = true;
    const client = new FieldTrackMobileApiClient({
      orgId: session.activeOrgId ?? "",
      baseUrl: session.baseUrl,
      authToken: session.accessToken,
    });
    setFailed(false);
    async function load() {
      const routes = await client.listTrips({
        ownerUserId: "city" in item ? session.user.id : item.userId,
        limit: 30,
      });
      if (!("city" in item)) {
        if (active) setResult({ routes, visits: [] });
        return;
      }
      const eligible = routes.filter(({ status }) =>
        status === "approved" || status === "in_progress" || status === "completed"
      );
      // shortcut: show activity from the six most recent authorized routes until the API can filter by store.
      const details = await Promise.all(eligible.slice(0, 6).map(({ id }) => client.getTripReview(encodeURIComponent(id))));
      if (!active) return;
      setResult({
        routes: [],
        visits: details.flatMap(({ trip, stops }) =>
          stops.filter(({ storeId, status }) => storeId === item.id && status !== "skipped")
            .map((stop) => ({ id: stop.id, label: trip.title, time: stop.plannedAt, visited: stop.status === "visited" }))
        ),
      });
    }
    void load().catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [item, retry, session.accessToken, session.activeOrgId, session.baseUrl, session.user.id]);

  return (
    <ScrollView style={{ backgroundColor: theme.colors.canvasBg }} contentContainerStyle={styles.page}>
      <WorkspaceHeader
        title={store?.name ?? ("role" in item && item.userId === session.user.id ? "Your profile" : "Team member")}
        context={store ? "Store directory" : "Team directory"}
        onBack={goBack}
        backLabel={store ? "Back to Stores" : "Back to Team"}
      />
      {store ? (
        <>
          <Text style={styles.title}>Location</Text>
          <Text style={styles.body}>{[store.addressLine1, store.city, store.region].filter(Boolean).join(", ")}</Text>
          {hasStoreCoordinates(store) && <VisitAction title="Directions" onPress={() =>
            void openStoreDirections(store).catch(() => Alert.alert("Could not open directions"))
          } />}
        </>
      ) : "role" in item && (
        <Text style={styles.body}>{memberRoles[item.role]} · {item.status}</Text>
      )}
      {failed ? <VisitAction title="Retry loading activity" onPress={() => setRetry((value) => value + 1)} /> :
        !result ? <View accessible accessibilityLabel="Loading activity" accessibilityState={{busy:true}}>
          {[0, 1].map((key) => <View key={key} style={styles.skeleton} />)}
        </View> : store ? (
          [false, true].map((visited) => {
            const rows = result.visits.filter((entry) => entry.visited === visited);
            return <View key={String(visited)}>
              <Text accessibilityRole="header" style={styles.title}>{visited ? "Visit history" : "Scheduled visits"}</Text>
              {!rows.length && <Text style={styles.support}>{visited ? "No completed stops in recent routes." : "No scheduled stops in recent routes."}</Text>}
              {rows.map((row) => <View key={row.id} style={styles.row}>
                <NativeIcon name={visited ? "history" : "visits"} color={theme.colors.link} />
                <View style={styles.description}>
                  <Text style={styles.title}>{row.label}</Text>
                  <Text style={styles.support}>{visited ? "Visited" : row.time ? formatTimestamp(row.time) : "Time to be confirmed"}</Text>
                </View>
              </View>)}
            </View>;
          })
        ) : (
          <>
            <Text accessibilityRole="header" style={styles.title}>Assigned routes</Text>
            {!result.routes.length && <Text style={styles.support}>No assigned routes.</Text>}
            {result.routes.map((route) => (
              <View key={route.id} style={styles.row}>
                <NativeIcon name="trips" color={theme.colors.link} />
                <View style={styles.description}>
                  <Text style={styles.title}>{route.title}</Text>
                  <Text style={styles.support}>{route.startDate} · {route.status.replaceAll("_", " ")}</Text>
                </View>
              </View>
            ))}
          </>
        )}
    </ScrollView>
  );
}

function DirectoryList({
  screen,
  session,
  scope,
  open,
}: Props & { open: (item: Row) => void }) {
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
        const snapshot = await (screen === "Stores"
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
            ? await client.listTeamPage(undefined, request.signal)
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
            void (screen === "Stores" ? evictStoreDirectory(scope) : saveWorkspaceSnapshot(scope, "team", null)).catch(() => {});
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
  }, [client, query, revision, scope, screen]);

  async function loadMore() {
    if (loading || !cursor || page.current) return;
    const request = new AbortController();
    page.current = request;
    setLoading(true);
    try {
      const result =
        screen === "Team"
          ? await client.listTeamPage(cursor, request.signal)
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

  const openWeb = (path: string) => {
    void Linking.openURL(new URL(path, session.baseUrl).toString()).catch(() =>
      setError("Could not open the workspace in your browser.")
    );
  };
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
          {screen === "Stores" ? (
            <TextInput
              accessibilityLabel="Search store directory"
              placeholder="Search by name, city or region"
              placeholderTextColor={theme.colors.textMuted}
              value={search}
              onChangeText={setSearch}
              style={styles.search}
              maxLength={120}
              returnKeyType="search"
              autoCorrect={false}
            />
          ) : (
            <VisitAction
              title="Open team management on the web"
              onPress={() => openWeb("/team")}
            />
          )}
          {stale && (
            <Text style={styles.support} accessibilityLiveRegion="polite">
              {screen === "Stores" ? "Showing last saved stores" : "Showing last saved team members"}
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
                {item.userId === session.user.id ? "You" : memberRoles[item.role]}
              </Text>
              <Text style={styles.support}>
                {item.status === "active"
                  ? "Active"
                  : item.status === "invited"
                    ? "Invited"
                    : "Deactivated"}{" "}
                · {item.userId.slice(0, 8)}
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
