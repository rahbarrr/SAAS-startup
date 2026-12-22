import {
  NavigationContainer,
  NavigationIndependentTree,
  useNavigationContainerRef,
} from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { formatTripDates, formatTripStatus } from "../services/formatting";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { JoinWorkspace } from "../components/JoinWorkspace";
import { NativeIcon } from "../components/NativeIcon";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { VisitAction } from "../components/VisitAction";
import {
  readWorkspaceSnapshot,
  saveWorkspaceSnapshot,
  type DirectoryScope,
} from "../services/storeDirectoryCache";
import { FieldTrackMobileApiClient, MobileRequestError } from "../services/api";
import { MobileAuthService } from "../services/auth";
import { TripRequestScreen } from "./TripRequestScreen";
import { createThemedStyles } from "../theme";
import type { MobileAuthSession, MobileTrip, MobileTripSummary } from "../types";

export interface TripSelectorScreenProps {
  session: MobileAuthSession;
  cacheScope: DirectoryScope | null;
  notificationTripId?: string;
  approvalQueue: boolean;
  onBack?: () => void;
  onNotificationTripClosed?: () => void;
  onSessionUpdated?: (session: MobileAuthSession) => void;
  onSelectOrganization: (orgId: string) => void;
  onSelectTrip: (trip: MobileTrip, apiClient: FieldTrackMobileApiClient) => void;
  onSignOut: () => void;
}

const TripStack = createNativeStackNavigator<{ List: undefined; Request: undefined }>();
export function TripSelectorScreen({
  session,
  cacheScope,
  notificationTripId,
  approvalQueue,
  onBack,
  onNotificationTripClosed,
  onSessionUpdated,
  onSelectOrganization,
  onSelectTrip,
  onSignOut,
}: TripSelectorScreenProps): React.JSX.Element {
  const { styles, theme } = useStyles();
  const [trips, setTrips] = useState<MobileTripSummary[]>([]);
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [progressOnly, setProgressOnly] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [cached, setCached] = useState(false);
  const requestVersion = useRef(0);
  const [loadState, setLoadState] = useState<"loading" | "refreshing" | "idle">("loading");
  const isLoading = loadState !== "idle";
  const [loadingTripId, setLoadingTripId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [orgNameInput, setOrgNameInput] = useState("");
  const [orgSlugInput, setOrgSlugInput] = useState("");
  const [isOnboardingSubmitting, setIsOnboardingSubmitting] = useState(false);

  const activeOrgId =
    session.activeOrgId ?? session.organizations[0]?.organization.id ?? null;

  const [request, setRequest] = useState<{ tripId?: string } | null>(null);
  const navigation = useNavigationContainerRef<{ List: undefined; Request: undefined }>();
  useEffect(() => {
    if ((request || notificationTripId) && navigation.isReady())
      navigation.navigate("Request");
  }, [request, notificationTripId, navigation]);
  const role = session.organizations.find(
    (item) => item.organization.id === activeOrgId
  )?.role;
  const canReview = role === "admin" || role === "manager";
  const reviewing = approvalQueue && canReview;
  const inProgress = canReview && !reviewing && progressOnly;
  const [completedWork, setCompletedWork] = useState(false);
  useEffect(() => {
    if (!onBack || request || notificationTripId) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => listener.remove();
  }, [notificationTripId, onBack, request]);
  const reviewClient = useMemo(
    () =>
      activeOrgId
        ? new FieldTrackMobileApiClient({
            baseUrl: session.baseUrl,
            authToken: session.accessToken,
            orgId: activeOrgId,
          })
        : null,
    [activeOrgId, session.accessToken, session.baseUrl]
  );

  const lastPage = useRef<{
    client: typeof reviewClient;
    search: string;
    reviewing: boolean;
    time: number;
  } | null>(null);

  const loadTrips = useCallback(
    async (cursor?: string, mode: "loading" | "refreshing" = "loading") => {
      const version = ++requestVersion.current;
      if (!cursor) lastPage.current = null;
      if (cursor) {
        setIsLoadingMore(true);
      } else {
        setLoadState(mode);
        setIsLoadingMore(false);
        setErrorMessage(null);
      }
      setPageError(null);
      const resource =
        (reviewing ? (completedWork ? "completed-work:" : "approvals:") : inProgress ? "progress:" : "trips:") +
        role;
      const cacheFirstPage = !cursor && !search && cacheScope;
      try {
        if (cacheFirstPage) {
          const saved = await readWorkspaceSnapshot<MobileTripSummary[]>(
            cacheFirstPage,
            resource
          ).catch(() => null);
          if (version !== requestVersion.current) return;
          if (saved) {
            setTrips(saved);
            setNextCursor(null);
            setCached(true);
          }
        }
        if (!reviewClient) {
          const refreshed = await MobileAuthService.refreshOrganizations(session);
          if (refreshed && version === requestVersion.current)
            onSessionUpdated?.(refreshed);
          return;
        }
        const page = reviewing
          ? completedWork
            ? await reviewClient.listTripsPage({
                status: "submitted_for_review",
                cursor,
                search,
              })
            : await reviewClient.listApprovalsPage({ cursor, search })
          : await reviewClient.listTripsPage({
              ownerUserId: canReview ? undefined : session.user.id,
              status: inProgress ? "in_progress" : undefined,
              includeOwnerName: inProgress,
              cursor,
              search,
            });
        if (version !== requestVersion.current) return;
        if (!cursor)
          lastPage.current = {
            client: reviewClient,
            search,
            reviewing,
            time: Date.now(),
          };
        setCached(false);
        if (cacheFirstPage)
          void saveWorkspaceSnapshot(cacheFirstPage, resource, page.items).catch(
            () => {}
          );
        setTrips((current) => {
          if (!cursor) return page.items;
          const seen = new Set(current.map((trip) => trip.id));
          return [...current, ...page.items.filter((trip) => !seen.has(trip.id))];
        });
        setNextCursor(page.nextCursor);
      } catch (err) {
        if (version !== requestVersion.current) return;
        if (err instanceof MobileRequestError && [401, 403].includes(err.status)) {
          setTrips([]);
          setNextCursor(null);
          setCached(false);
          if (cacheScope)
            void saveWorkspaceSnapshot(cacheScope, resource, null).catch(() => {});
        }
        const message =
          err instanceof Error ? err.message : "Failed to load field trips.";
        if (cursor) setPageError(message);
        else setErrorMessage(message);
      } finally {
        if (version === requestVersion.current) {
          setLoadState("idle");
          setIsLoadingMore(false);
        }
      }
    },
    [
      cacheScope,
      canReview,
      completedWork,
      inProgress,
      onSessionUpdated,
      reviewClient,
      reviewing,
      role,
      search,
      session,
    ]
  );

  useEffect(() => {
    const last = lastPage.current;
    if (
      last &&
      last.client === reviewClient &&
      last.search === search &&
      last.reviewing === reviewing &&
      Date.now() - last.time < 15_000
    ) {
      setIsLoadingMore(false);
      return;
    }
    void loadTrips();
    return () => {
      requestVersion.current += 1;
    };
  }, [loadTrips, reviewClient, reviewing, search]);

  const refreshTrips = () => void loadTrips(undefined, "refreshing");

  const applySearch = (value: string) => {
    Keyboard.dismiss();
    const term = value.trim();
    if (term === search) return;
    requestVersion.current += 1;
    setTrips([]);
    setCached(false);
    setNextCursor(null);
    setErrorMessage(null);
    setLoadState("loading");
    setSearch(term);
  };

  const handleCreateWorkspace = async () => {
    const trimmedName = orgNameInput.trim();
    const derivedSlug = (
      orgSlugInput.trim() ||
      trimmedName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
    ).slice(0, 64);

    if (trimmedName.length < 2) {
      setErrorMessage("Please enter an organization name (at least 2 characters).");
      return;
    }

    setIsOnboardingSubmitting(true);
    setErrorMessage(null);
    try {
      const client = new FieldTrackMobileApiClient({
        baseUrl: session.baseUrl,
        authToken: session.accessToken,
        orgId: "",
      });
      await client.createOrganization({
        name: trimmedName,
        slug: derivedSlug,
      });
      const refreshed = await MobileAuthService.refreshOrganizations(session);
      if (refreshed) {
        onSessionUpdated?.(refreshed);
      }
      setOrgNameInput("");
      setOrgSlugInput("");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to create workspace.");
    } finally {
      setIsOnboardingSubmitting(false);
    }
  };

  const handleOpenTrip = async (summary: MobileTripSummary) => {
    if (!activeOrgId) return;
    setLoadingTripId(summary.id);
    setErrorMessage(null);
    try {
      const client = new FieldTrackMobileApiClient({
        baseUrl: session.baseUrl,
        authToken: session.accessToken,
        orgId: activeOrgId,
      });
      const executableTrip = await client.getExecutableTrip(summary.id);
      onSelectTrip(executableTrip, client);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to load trip stops and store coordinates."
      );
    } finally {
      setLoadingTripId(null);
    }
  };

  return (
    <NavigationIndependentTree>
      <NavigationContainer
        ref={navigation}
        onReady={() => {
          if (request || notificationTripId) navigation.navigate("Request");
        }}
      >
        <TripStack.Navigator
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: theme.colors.canvasBg },
          }}
        >
          <TripStack.Screen name="List">
            {() => (
              <KeyboardAvoidingView
                style={styles.container}
                behavior={Platform.OS === "ios" ? "padding" : "height"}
              >
                <FlatList
                  data={trips}
                  initialNumToRender={5}
                  maxToRenderPerBatch={6}
                  windowSize={7}
                  refreshing={loadState === "refreshing"}
                  onRefresh={refreshTrips}
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode="on-drag"
                  ListHeaderComponent={
                    <>
                      <WorkspaceHeader
                        title={reviewing ? "Approvals" : "Trips"}
                        context={
                          reviewing
                            ? completedWork
                              ? "Completed work awaiting review"
                              : "Submitted trips awaiting a decision"
                            : canReview
                              ? "Workspace trips"
                              : "Assigned fieldwork"
                        }
                      />
                      {reviewing && role === "manager" && (
                        <VisitAction
                          title={
                            completedWork ? "Show trip requests" : "Show completed work"
                          }
                          onPress={() => {
                            requestVersion.current += 1;
                            lastPage.current = null;
                            setTrips([]);
                            setNextCursor(null);
                            setCompletedWork(!completedWork);
                          }}
                        />
                      )}
                      {!activeOrgId && (
                        <TouchableOpacity
                          accessibilityRole="button"
                          style={styles.signOutBtn}
                          onPress={onSignOut}
                        >
                          <Text style={styles.signOutText}>Sign out</Text>
                        </TouchableOpacity>
                      )}

                      {/* Organization Selector */}
                      {session.organizations.length > 0 ? (
                        (session.organizations.length > 1 || !activeOrgId) && (
                          <View style={styles.orgRow}>
                            <Text style={styles.orgLabel}>Workspace:</Text>
                            <View style={styles.orgPills}>
                              {session.organizations.map((membership) => {
                                const isSelected =
                                  membership.organization.id === activeOrgId;
                                return (
                                  <TouchableOpacity
                                    accessibilityRole="button"
                                    accessibilityState={{ selected: isSelected }}
                                    key={membership.organization.id}
                                    style={[
                                      styles.orgPill,
                                      isSelected ? styles.orgPillSelected : null,
                                    ]}
                                    onPress={() =>
                                      onSelectOrganization(membership.organization.id)
                                    }
                                  >
                                    <Text
                                      style={[
                                        styles.orgPillText,
                                        isSelected ? styles.orgPillTextSelected : null,
                                      ]}
                                    >
                                      {membership.organization.name}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                          </View>
                        )
                      ) : (
                        <View style={styles.warningBox}>
                          <Text style={styles.warningText}>
                            Your account does not belong to an active organization
                            workspace yet. Create a workspace or accept an invitation
                            token below, or tap Refresh.
                          </Text>

                          <View style={styles.onboardingCard}>
                            <Text style={styles.onboardingTitle}>Create Workspace</Text>
                            <Text style={styles.onboardingTitle}>Organization name</Text>
                            <TextInput
                              accessibilityLabel="Organization name"
                              style={styles.onboardingInput}
                              value={orgNameInput}
                              onChangeText={setOrgNameInput}
                              placeholder="Organization name"
                              placeholderTextColor={theme.colors.textMuted}
                              editable={!isOnboardingSubmitting}
                            />
                            <Text style={styles.onboardingTitle}>
                              Workspace slug (optional)
                            </Text>
                            <TextInput
                              accessibilityLabel="Workspace slug (optional)"
                              autoCorrect={false}
                              style={styles.onboardingInput}
                              value={orgSlugInput}
                              onChangeText={setOrgSlugInput}
                              placeholder="Slug (optional, e.g. apex-field-ops)"
                              placeholderTextColor={theme.colors.textMuted}
                              autoCapitalize="none"
                              editable={!isOnboardingSubmitting}
                            />
                            <TouchableOpacity
                              style={styles.onboardingBtn}
                              onPress={handleCreateWorkspace}
                              disabled={isOnboardingSubmitting}
                            >
                              <Text style={styles.onboardingBtnText}>
                                {isOnboardingSubmitting ? "Working…" : "Create workspace"}
                              </Text>
                            </TouchableOpacity>

                            <JoinWorkspace
                              session={session}
                              busy={isOnboardingSubmitting}
                              setBusy={setIsOnboardingSubmitting}
                              onJoined={onSessionUpdated}
                            />
                          </View>
                        </View>
                      )}

                      {cached && (
                        <Text accessibilityLiveRegion="polite" style={styles.stateText}>
                          Showing the last saved list
                        </Text>
                      )}
                      {errorMessage ? (
                        <View style={styles.errorBox}>
                          <Text accessibilityRole="alert" style={styles.errorText}>
                            {errorMessage}
                          </Text>
                        </View>
                      ) : null}

                      <View style={styles.sectionHeader}>
                        <Text style={styles.sectionTitle}>
                          {reviewing ? "Approval queue" : inProgress ? "Trip progress" : "Trip list"}
                        </Text>
                        <TouchableOpacity
                          style={styles.refreshBtn}
                          onPress={refreshTrips}
                          disabled={isLoading || isLoadingMore}
                        >
                          <Text style={styles.refreshBtnText}>
                            {loadState === "loading" && trips.length === 0
                              ? "Loading…"
                              : isLoading ? "Refreshing…" : "Refresh"}
                          </Text>
                        </TouchableOpacity>
                      </View>

                      {canReview && !reviewing && (
                        <View accessibilityRole="radiogroup" style={styles.orgPills}>
                          {[false, true].map((activeOnly) => (
                            <VisitAction key={String(activeOnly)}
                              title={activeOnly ? "In progress" : "All trips"}
                              checked={inProgress === activeOnly}
                              onPress={() => {
                                if (inProgress === activeOnly) return;
                                requestVersion.current += 1;
                                lastPage.current = null;
                                setTrips([]);
                                setNextCursor(null);
                                setCached(false);
                                setLoadState("loading");
                                setProgressOnly(activeOnly);
                              }}
                            />
                          ))}
                        </View>
                      )}
                      <View style={styles.tripSearch}>
                        <TextInput
                          accessibilityLabel="Search trips"
                          style={styles.searchInput}
                          placeholder="Search trips"
                          placeholderTextColor={theme.colors.textMuted}
                          value={searchText}
                          onChangeText={setSearchText}
                          maxLength={120}
                          returnKeyType="search"
                          onSubmitEditing={() => applySearch(searchText)}
                        />
                        <VisitAction
                          title="Search"
                          onPress={() => applySearch(searchText)}
                        />
                        {searchText || search ? (
                          <VisitAction
                            title="Clear"
                            onPress={() => {
                              setSearchText("");
                              applySearch("");
                            }}
                          />
                        ) : null}
                      </View>

                      {activeOrgId && !reviewing && (
                        <VisitAction
                          title={role === "manager" ? "Assign trip" : "New trip request"}
                          primary
                          onPress={() => setRequest({})}
                        />
                      )}
                    </>
                  }
                  ListEmptyComponent={
                    isLoading ? (
                      <View style={styles.centeredState}>
                        <View
                          accessible
                          accessibilityLabel="Loading trip list"
                          accessibilityState={{ busy: true }}
                          style={{ width: "100%", gap: 10 }}
                        >
                          {[0, 1, 2].map((i) => (
                            <View
                              key={i}
                              style={{
                                height: 40,
                                backgroundColor: theme.colors.primarySoft,
                                borderRadius: 4,
                              }}
                            />
                          ))}
                        </View>
                        <Text style={styles.stateText}>Loading your field trips…</Text>
                      </View>
                    ) : trips.length === 0 && errorMessage ? undefined : trips.length ===
                      0 ? (
                      <View style={styles.emptyCard}>
                        <Text style={styles.emptyTitle}>
                          {reviewing ? "No approvals found" : inProgress ? "No trips in progress" : "No trips found"}
                        </Text>
                        <Text style={styles.emptySubtitle}>
                          {search
                            ? "Try a different search or clear the filter."
                            : reviewing
                              ? "Submitted trips will appear here."
                              : inProgress ? "Switch to All trips to see planned and completed trips."
                              : "Create a trip request with store stops to get started."}
                        </Text>
                      </View>
                    ) : undefined
                  }

                  keyExtractor={(item) => item.id}
                  contentContainerStyle={styles.listContent}
                  ListFooterComponent={
                    nextCursor && !isLoading ? (
                      <View>
                        {pageError && (
                          <Text accessibilityRole="alert" style={styles.errorText}>
                            {pageError}
                          </Text>
                        )}
                        <VisitAction
                          title={
                            isLoadingMore
                              ? "Loading more trips…"
                              : pageError
                                ? "Retry loading trips"
                                : "Load more trips"
                          }
                          onPress={() => void loadTrips(nextCursor)}
                          disabled={isLoadingMore || loadingTripId !== null}
                        />
                      </View>
                    ) : undefined
                  }
                  renderItem={({ item }) => {
                    const isOpening = loadingTripId === item.id;
                    const assignment = inProgress
                      ? [item.ownerName || "Assigned employee",
                          [item.startLocation, item.destinationCity].filter(Boolean).join(" → ")]
                        .filter(Boolean).join(" · ")
                      : "";
                    const canExecute =
                      !item.managerAssigned &&
                      item.ownerUserId === session.user.id &&
                      (item.status === "approved" || item.status === "in_progress");
                    return (
                      <TouchableOpacity
                        style={styles.tripCard}
                        accessibilityRole="button"
                        accessibilityLabel={
                          [item.title, formatTripStatus(item.status), assignment].filter(Boolean).join(", ")
                        }
                        onPress={() => {
                          if (canExecute) {
                            void handleOpenTrip(item);
                          } else {
                            setRequest({ tripId: item.id });
                          }
                        }}
                        disabled={loadingTripId !== null}
                      >
                        <View style={styles.tripCardHeader}>
                          <NativeIcon name={reviewing ? "approvals" : "trips"} color={theme.colors.link} size={19} />
                          <Text style={styles.tripTitle}>{item.title}</Text>
                          <Text
                            style={[
                              styles.statusBadge,
                              item.status === "approved" || item.status === "completed"
                                ? styles.statusApproved
                                : styles.statusInProgress,
                            ]}
                          >
                            {formatTripStatus(item.status)}
                          </Text>
                        </View>

                        <Text style={styles.tripDates}>
                          {isOpening ? "Opening trip…" : formatTripDates(item.startDate, item.endDate)}
                        </Text>
                        {assignment ? (
                          <Text style={styles.tripPurpose}>{assignment}</Text>
                        ) : item.purpose ? (
                          <Text style={styles.tripPurpose} numberOfLines={2}>
                            {item.purpose}
                          </Text>
                        ) : null}
                      </TouchableOpacity>
                    );
                  }}
                />
              </KeyboardAvoidingView>
            )}
          </TripStack.Screen>
          {(request || notificationTripId) && reviewClient && (
            <TripStack.Screen name="Request" options={{ gestureEnabled: false }}>
              {() => (
                <TripRequestScreen
                  key={notificationTripId ?? request?.tripId ?? "new"}
                  cacheScope={cacheScope}
                  client={reviewClient}
                  tripId={notificationTripId ?? request?.tripId}
                  userId={session.user.id}
                  canReview={canReview}
                  manager={role === "manager"}
                  onExecute={(trip) => void handleOpenTrip(trip)}
                  onClose={() => {
                    setRequest(null);
                    if (notificationTripId) onNotificationTripClosed?.();
                    void loadTrips();
                  }}
                />
              )}
            </TripStack.Screen>
          )}
        </TripStack.Navigator>
      </NavigationContainer>
    </NavigationIndependentTree>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.canvasBg,
      paddingHorizontal: theme.space.lg,
      paddingTop: 16,
      paddingBottom: 16,
    },
    tripSearch: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 8,
      marginBottom: 12,
    },
    searchInput: {
      flexGrow: 1,
      flexBasis: 140,
      minHeight: 48,
      paddingHorizontal: 12,
      borderRadius: theme.radii.input,
      borderWidth: 1,
      borderColor: theme.colors.borderStrong,
      backgroundColor: theme.colors.surfaceCard,
      color: theme.colors.textPrimary,
    },
    signOutBtn: {
      minHeight: theme.control.target,
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceCard,
      borderWidth: 1,
      borderColor: theme.colors.borderSubtle,
      paddingHorizontal: 15,
      paddingVertical: 10,
      borderRadius: theme.radii.pill,
    },
    signOutText: {
      fontSize: 14,
      fontWeight: "600",
      color: theme.colors.textPrimary,
    },
    orgRow: {
      marginBottom: 12,
    },
    orgLabel: {
      fontSize: 13,
      fontWeight: "600",
      color: theme.colors.textSecondary,
      marginBottom: 6,
    },
    orgPills: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    orgPill: {
      minHeight: theme.control.target,
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceCard,
      borderWidth: 1,
      borderColor: theme.colors.borderSubtle,
      borderRadius: theme.radii.pill,
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    orgPillSelected: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    orgPillText: {
      fontSize: 14,
      fontWeight: "600",
      color: theme.colors.textSecondary,
    },
    orgPillTextSelected: {
      color: theme.colors.onPrimary,
    },
    featuredTrip: {
      backgroundColor: theme.colors.primarySoft,
      borderRadius: theme.radii.card,
      padding: 16,
      marginBottom: 16,
      gap: 8,
    },
    featuredStatus: { fontSize: 14, color: theme.colors.textSecondary },
    featuredTitle: { fontSize: 24, fontWeight: "600", color: theme.colors.textPrimary },
    warningBox: {
      backgroundColor: theme.colors.warningSoft,
      borderColor: theme.colors.borderStrong,
      borderWidth: 1,
      borderRadius: 14,
      padding: 12,
      marginBottom: 12,
    },
    warningText: {
      fontSize: 14,
      color: theme.colors.warningText,
      lineHeight: 17,
    },
    onboardingCard: {
      marginTop: 10,
      backgroundColor: theme.colors.surfaceCard,
      borderRadius: 14,
      padding: 12,
      borderWidth: 1,
      borderColor: theme.colors.borderStrong,
    },
    onboardingTitle: {
      fontSize: 14,
      fontWeight: "600",
      color: theme.colors.textPrimary,
      marginBottom: 6,
    },
    onboardingInput: {
      minHeight: theme.control.target,
      justifyContent: "center",
      backgroundColor: theme.colors.canvasBg,
      borderWidth: 1,
      borderColor: theme.colors.borderStrong,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 14,
      color: theme.colors.textPrimary,
      marginBottom: 6,
    },
    onboardingBtn: {
      minHeight: theme.control.target,
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: theme.radii.pill,
      paddingVertical: 9,
      alignItems: "center",
    },
    onboardingBtnText: {
      color: theme.colors.onPrimary,
      fontSize: 14,
      fontWeight: "600",
    },
    errorBox: {
      backgroundColor: theme.colors.dangerSoft,
      borderColor: theme.colors.borderStrong,
      borderWidth: 1,
      borderRadius: 12,
      padding: 12,
      marginBottom: 12,
    },
    errorText: {
      fontSize: 14,
      color: theme.colors.dangerText,
      lineHeight: 17,
    },
    sectionHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 10,
    },
    sectionTitle: {
      fontSize: 15,
      fontWeight: "600",
      color: theme.colors.textPrimary,
    },
    refreshBtn: {
      minHeight: theme.control.target,
      justifyContent: "center",
      paddingHorizontal: 12,
      paddingVertical: 5,
      backgroundColor: theme.colors.primarySoft,
      borderRadius: theme.radii.pill,
    },
    refreshBtnText: {
      fontSize: 14,
      fontWeight: "600",
      color: theme.colors.link,
    },
    infoBanner: {
      backgroundColor: theme.colors.surfaceCard,
      borderColor: theme.colors.borderSubtle,
      borderWidth: 1,
      borderRadius: 14,
      padding: 10,
      marginBottom: 10,
    },
    infoBannerText: {
      fontSize: 13,
      color: theme.colors.textSecondary,
      lineHeight: 16,
    },
    centeredState: {
      flex: 1,
      justifyContent: "center",
      alignItems: "center",
      padding: 24,
    },
    stateText: {
      fontSize: 13,
      color: theme.colors.textSecondary,
      marginTop: 10,
    },
    emptyCard: {
      backgroundColor: theme.colors.surfaceCard,
      borderRadius: theme.radii.card,
      padding: 20,
      borderWidth: 1,
      borderColor: theme.colors.borderSubtle,
      marginTop: 12,
    },
    emptyTitle: {
      fontSize: 15,
      fontWeight: "600",
      color: theme.colors.textPrimary,
      marginBottom: 6,
    },
    emptySubtitle: {
      fontSize: 13,
      color: theme.colors.textSecondary,
      lineHeight: 19,
    },
    listContent: {
      width: "100%",
      maxWidth: 720,
      alignSelf: "center",
      paddingBottom: 24,
    },
    tripCard: {
      minHeight: 60,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSubtle,
      gap: 4,
    },
    tripCardHeader: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      justifyContent: "space-between",
      alignItems: "flex-start",
      marginBottom: 4,
    },
    tripTitle: {
      flexGrow: 1,
      flexBasis: 120,
      fontSize: 15,
      fontWeight: "600",
      color: theme.colors.textPrimary,
      marginRight: 8,
    },
    statusBadge: {
      fontSize: theme.type.supporting,
      fontWeight: "600",
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: theme.radii.pill,
    },
    statusApproved: {
      backgroundColor: theme.colors.emeraldSoft,
      color: theme.colors.emeraldText,
    },
    statusInProgress: {
      backgroundColor: theme.colors.primarySoft,
      color: theme.colors.link,
    },
    tripDates: {
      fontSize: 14,
      color: theme.colors.textSecondary,
      marginBottom: 4,
    },
    tripPurpose: {
      fontSize: 14,
      color: theme.colors.textSecondary,
    },
    selectTripBtn: {
      backgroundColor: theme.colors.primary,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: "center",
      marginTop: 8,
    },
    selectTripBtnText: {
      color: theme.colors.onPrimary,
      fontSize: 13,
      fontWeight: "600",
    },
  })
);
