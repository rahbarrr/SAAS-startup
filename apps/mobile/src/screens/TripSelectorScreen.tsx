import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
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
import { FieldTrackMobileApiClient } from "../services/api";
import { MobileAuthService } from "../services/auth";
import { TripRequestScreen } from "./TripRequestScreen";
import { MOBILE_THEME } from "../theme";
import type { MobileAuthSession, MobileTrip, MobileTripSummary } from "../types";

export interface TripSelectorScreenProps {
  session: MobileAuthSession;
  notificationTripId?: string;
  onNotificationTripClosed?: () => void;
  onSessionUpdated?: (session: MobileAuthSession) => void;
  onSelectOrganization: (orgId: string) => void;
  onSelectTrip: (trip: MobileTrip, apiClient: FieldTrackMobileApiClient) => void;
  onSignOut: () => void;
}

export function TripSelectorScreen({
  session,
  notificationTripId,
  onNotificationTripClosed,
  onSessionUpdated,
  onSelectOrganization,
  onSelectTrip,
  onSignOut,
}: TripSelectorScreenProps): React.JSX.Element {
  const [trips, setTrips] = useState<MobileTripSummary[]>([]);
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const requestVersion = useRef(0);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingTripId, setLoadingTripId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [orgNameInput, setOrgNameInput] = useState("");
  const [orgSlugInput, setOrgSlugInput] = useState("");
  const [inviteTokenInput, setInviteTokenInput] = useState("");
  const [isOnboardingSubmitting, setIsOnboardingSubmitting] = useState(false);

  const activeOrgId =
    session.activeOrgId ?? session.organizations[0]?.organization.id ?? null;

  const [request, setRequest] = useState<{ tripId?: string } | null>(null);
  const role = session.organizations.find(
    (item) => item.organization.id === activeOrgId
  )?.role;
  const canReview = role === "admin" || role === "manager";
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

  const loadTrips = useCallback(
    async (cursor?: string) => {
      const version = ++requestVersion.current;
      if (cursor) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
        setIsLoadingMore(false);
        setErrorMessage(null);
      }
      setPageError(null);
      try {
        if (!reviewClient) {
          const refreshed = await MobileAuthService.refreshOrganizations(session);
          if (refreshed && version === requestVersion.current)
            onSessionUpdated?.(refreshed);
          return;
        }
        const page = await reviewClient.listTripsPage({
          ownerUserId: canReview ? undefined : session.user.id,
          cursor,
          search,
        });
        if (version !== requestVersion.current) return;
        setTrips((current) => {
          if (!cursor) return page.items;
          const seen = new Set(current.map((trip) => trip.id));
          return [...current, ...page.items.filter((trip) => !seen.has(trip.id))];
        });
        setNextCursor(page.nextCursor);
      } catch (err) {
        if (version !== requestVersion.current) return;
        const message =
          err instanceof Error ? err.message : "Failed to load field trips.";
        if (cursor) setPageError(message);
        else setErrorMessage(message);
      } finally {
        if (version === requestVersion.current) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [canReview, onSessionUpdated, reviewClient, search, session]
  );

  useEffect(() => {
    void loadTrips();
    return () => {
      requestVersion.current += 1;
    };
  }, [loadTrips]);

  const applySearch = (value: string) => {
    Keyboard.dismiss();
    const term = value.trim();
    if (term === search) return;
    requestVersion.current += 1;
    setTrips([]);
    setNextCursor(null);
    setErrorMessage(null);
    setIsLoading(true);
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

  const handleAcceptInviteToken = async () => {
    const token = inviteTokenInput.trim();
    if (!token) {
      setErrorMessage("Please paste your workspace invitation token.");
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
      await client.acceptInvitation({ token });
      const refreshed = await MobileAuthService.refreshOrganizations(session);
      if (refreshed) {
        onSessionUpdated?.(refreshed);
      }
      setInviteTokenInput("");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to accept invitation."
      );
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

  if ((request || notificationTripId) && reviewClient) {
    return (
      <TripRequestScreen
        client={reviewClient}
        tripId={notificationTripId ?? request?.tripId}
        userId={session.user.id}
        canReview={canReview}
        onClose={() => {
          setRequest(null);
          if (notificationTripId) onNotificationTripClosed?.();
          void loadTrips();
        }}
      />
    );
  }

  const executableTrips = trips.filter(
    (item) =>
      item.ownerUserId === session.user.id &&
      (item.status === "approved" || item.status === "in_progress")
  );
  const pendingOrDraftCount = trips.filter(
    (t) =>
      t.status === "draft" || t.status === "submitted" || t.status === "changes_requested"
  ).length;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <FlatList
        data={isLoading ? [] : trips}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={
          <>
            {/* User & Workspace Bar */}
            <View style={styles.topBar}>
              <View style={styles.userCol}>
                <Text style={styles.screenTitle}>Select Active Field Trip</Text>
                <Text style={styles.userEmail}>{session.user.email}</Text>
              </View>
              <TouchableOpacity style={styles.signOutBtn} onPress={onSignOut}>
                <Text style={styles.signOutText}>Sign Out</Text>
              </TouchableOpacity>
            </View>

            {/* Organization Selector */}
            {session.organizations.length > 0 ? (
              <View style={styles.orgRow}>
                <Text style={styles.orgLabel}>Workspace:</Text>
                <View style={styles.orgPills}>
                  {session.organizations.map((membership) => {
                    const isSelected = membership.organization.id === activeOrgId;
                    return (
                      <TouchableOpacity
                        key={membership.organization.id}
                        style={[
                          styles.orgPill,
                          isSelected ? styles.orgPillSelected : null,
                        ]}
                        onPress={() => onSelectOrganization(membership.organization.id)}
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
            ) : (
              <View style={styles.warningBox}>
                <Text style={styles.warningText}>
                  Your account does not belong to an active organization workspace yet.
                  Create a workspace or accept an invitation token below, or tap Refresh.
                </Text>

                <View style={styles.onboardingCard}>
                  <Text style={styles.onboardingTitle}>Create Workspace</Text>
                  <Text style={styles.onboardingTitle}>Organization name</Text>
                  <TextInput
                    accessibilityLabel="Organization name"
                    style={styles.onboardingInput}
                    value={orgNameInput}
                    onChangeText={setOrgNameInput}
                    placeholder="Organization name (e.g. Apex Field Ops)"
                    placeholderTextColor="#94a3b8"
                    editable={!isOnboardingSubmitting}
                  />
                  <Text style={styles.onboardingTitle}>Workspace slug (optional)</Text>
                  <TextInput
                    accessibilityLabel="Workspace slug (optional)"
                    autoCorrect={false}
                    style={styles.onboardingInput}
                    value={orgSlugInput}
                    onChangeText={setOrgSlugInput}
                    placeholder="Slug (optional, e.g. apex-field-ops)"
                    placeholderTextColor="#94a3b8"
                    autoCapitalize="none"
                    editable={!isOnboardingSubmitting}
                  />
                  <TouchableOpacity
                    style={styles.onboardingBtn}
                    onPress={handleCreateWorkspace}
                    disabled={isOnboardingSubmitting}
                  >
                    <Text style={styles.onboardingBtnText}>
                      {isOnboardingSubmitting
                        ? "Working…"
                        : "Create Organization Workspace"}
                    </Text>
                  </TouchableOpacity>

                  <Text style={[styles.onboardingTitle, { marginTop: 10 }]}>
                    Or Accept Invitation Token
                  </Text>
                  <TextInput
                    style={styles.onboardingInput}
                    accessibilityLabel="Invitation token"
                    autoCorrect={false}
                    value={inviteTokenInput}
                    onChangeText={setInviteTokenInput}
                    placeholder="Paste invitation token"
                    placeholderTextColor="#94a3b8"
                    autoCapitalize="none"
                    editable={!isOnboardingSubmitting}
                  />
                  <TouchableOpacity
                    style={styles.onboardingSecondaryBtn}
                    onPress={handleAcceptInviteToken}
                    disabled={isOnboardingSubmitting}
                  >
                    <Text style={styles.onboardingSecondaryBtnText}>
                      Accept Workspace Invitation
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {errorMessage ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            ) : null}

            {/* Compact 2-Column Mobile KPI Grid (Section 2) */}
            <View style={styles.kpiGridRow}>
              <View style={styles.kpiCompactCard}>
                <View style={styles.kpiCompactHeader}>
                  <View
                    style={[
                      styles.kpiDot,
                      { backgroundColor: MOBILE_THEME.colors.electricBlue },
                    ]}
                  />
                  <Text style={styles.kpiCompactLabel}>Active Routes</Text>
                </View>
                <Text style={styles.kpiCompactValue}>{executableTrips.length}</Text>
                <Text style={styles.kpiCompactSub}>Authorized &amp; ready</Text>
              </View>
              <View style={styles.kpiCompactCard}>
                <View style={styles.kpiCompactHeader}>
                  <View
                    style={[
                      styles.kpiDot,
                      { backgroundColor: MOBILE_THEME.colors.emeraldLive },
                    ]}
                  />
                  <Text style={styles.kpiCompactLabel}>Store Geofence</Text>
                </View>
                <Text style={styles.kpiCompactValue}>150m</Text>
                <Text style={styles.kpiCompactSub}>60s GPS cadence</Text>
              </View>
            </View>

            {/* Reference Dark Obsidian Field Summary Card (Section 3) */}
            <View style={styles.heroObsidianCard}>
              <View style={styles.heroHeaderRow}>
                <View>
                  <Text style={styles.heroEyebrow}>Field Operations Summary</Text>
                  <Text style={styles.heroValue}>
                    {executableTrips.length} Active Routes
                  </Text>
                </View>
                <View style={styles.heroLivePill}>
                  <Text style={styles.heroLivePillText}>● 60s GPS</Text>
                </View>
              </View>
              <Text style={styles.heroSubtitle}>
                150m store geofencing • {pendingOrDraftCount} pending/draft itineraries
              </Text>
              <View style={styles.heroBarTrack}>
                <View
                  style={[
                    styles.heroBarPrimary,
                    {
                      flex: Math.max(1, executableTrips.length),
                    },
                  ]}
                />
                <View
                  style={[
                    styles.heroBarSecondary,
                    {
                      flex: Math.max(1, pendingOrDraftCount),
                    },
                  ]}
                />
              </View>
            </View>

            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Trips ({trips.length} loaded)</Text>
              <TouchableOpacity
                style={styles.refreshBtn}
                onPress={() => void loadTrips()}
                disabled={isLoading || isLoadingMore}
              >
                <Text style={styles.refreshBtnText}>
                  {isLoading ? "Refreshing…" : "↻ Refresh"}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.tripSearch}>
              <TextInput
                accessibilityLabel="Search trips"
                style={styles.searchInput}
                placeholder="Search trips"
                placeholderTextColor={MOBILE_THEME.colors.textMuted}
                value={searchText}
                onChangeText={setSearchText}
                maxLength={120}
                returnKeyType="search"
                onSubmitEditing={() => applySearch(searchText)}
              />
              <VisitAction title="Search" onPress={() => applySearch(searchText)} />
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

            {pendingOrDraftCount > 0 ? (
              <View style={styles.infoBanner}>
                <Text style={styles.infoBannerText}>
                  Note: You also have {pendingOrDraftCount} trip(s) in draft/submitted
                  status. Only manager-approved or in-progress trips can activate store
                  geofencing.
                </Text>
              </View>
            ) : null}

            {activeOrgId && (
              <VisitAction title="New trip request" onPress={() => setRequest({})} />
            )}
          </>
        }
        ListEmptyComponent={
          isLoading ? (
            <View style={styles.centeredState}>
              <ActivityIndicator size="large" color={MOBILE_THEME.colors.forest800} />
              <Text style={styles.stateText}>Loading your field trips…</Text>
            </View>
          ) : trips.length === 0 && errorMessage ? undefined : trips.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No trips found</Text>
              <Text style={styles.emptySubtitle}>
                {search
                  ? "Try a different search or clear the filter."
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
          const canExecute =
            item.ownerUserId === session.user.id &&
            (item.status === "approved" || item.status === "in_progress");
          return (
            <View style={styles.tripCard}>
              <View style={styles.tripCardHeader}>
                <Text style={styles.tripTitle}>{item.title}</Text>
                <Text
                  style={[
                    styles.statusBadge,
                    item.status === "in_progress"
                      ? styles.statusInProgress
                      : styles.statusApproved,
                  ]}
                >
                  {item.status.replace("_", " ").toUpperCase()}
                </Text>
              </View>

              <Text style={styles.tripDates}>
                Schedule: {item.startDate} → {item.endDate}
              </Text>
              {item.purpose ? (
                <Text style={styles.tripPurpose} numberOfLines={2}>
                  {item.purpose}
                </Text>
              ) : null}

              <TouchableOpacity
                style={styles.selectTripBtn}
                accessibilityRole="button"
                onPress={() => {
                  if (canExecute) {
                    void handleOpenTrip(item);
                  } else {
                    setRequest({ tripId: item.id });
                  }
                }}
                disabled={loadingTripId !== null}
              >
                <Text style={styles.selectTripBtnText}>
                  {isOpening
                    ? "Opening trip…"
                    : canExecute
                      ? "Open trip"
                      : "View trip details"}
                </Text>
              </TouchableOpacity>
            </View>
          );
        }}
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
    borderRadius: MOBILE_THEME.radii.input,
    borderWidth: 1,
    borderColor: MOBILE_THEME.colors.borderStrong,
    backgroundColor: MOBILE_THEME.colors.surfaceCard,
    color: MOBILE_THEME.colors.textPrimary,
  },
  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  userCol: {
    flex: 1,
    marginRight: 12,
  },
  screenTitle: {
    fontSize: 25,
    fontWeight: "800",
    letterSpacing: -0.7,
    color: MOBILE_THEME.colors.textPrimary,
  },
  userEmail: {
    fontSize: 12,
    color: MOBILE_THEME.colors.textSecondary,
    marginTop: 2,
  },
  signOutBtn: {
    backgroundColor: MOBILE_THEME.colors.surfaceCard,
    borderWidth: 1,
    borderColor: MOBILE_THEME.colors.borderSubtle,
    paddingHorizontal: 15,
    paddingVertical: 10,
    borderRadius: MOBILE_THEME.radii.pill,
  },
  signOutText: {
    fontSize: 12,
    fontWeight: "700",
    color: MOBILE_THEME.colors.textPrimary,
  },
  orgRow: {
    marginBottom: 12,
  },
  orgLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: MOBILE_THEME.colors.textSecondary,
    textTransform: "uppercase",
    marginBottom: 6,
  },
  orgPills: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  orgPill: {
    backgroundColor: MOBILE_THEME.colors.surfaceCard,
    borderWidth: 1,
    borderColor: MOBILE_THEME.colors.borderSubtle,
    borderRadius: MOBILE_THEME.radii.pill,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  orgPillSelected: {
    backgroundColor: MOBILE_THEME.colors.electricBlue,
    borderColor: MOBILE_THEME.colors.electricBlue,
  },
  orgPillText: {
    fontSize: 12,
    fontWeight: "700",
    color: MOBILE_THEME.colors.textSecondary,
  },
  orgPillTextSelected: {
    color: "#ffffff",
  },
  heroObsidianCard: {
    backgroundColor: MOBILE_THEME.colors.obsidianHero,
    borderRadius: 24,
    padding: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  heroHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  heroLivePill: {
    backgroundColor: "rgba(16, 185, 129, 0.16)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  heroLivePillText: {
    fontSize: 10,
    fontWeight: "700",
    color: MOBILE_THEME.colors.emeraldLive,
  },
  kpiGridRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 10,
  },
  kpiCompactCard: {
    flex: 1,
    backgroundColor: MOBILE_THEME.colors.surfaceCard,
    borderRadius: 20,
    padding: 15,
    borderWidth: 1,
    borderColor: MOBILE_THEME.colors.borderSubtle,
    shadowColor: "#10291F",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
  },
  kpiCompactHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 4,
  },
  kpiDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginRight: 6,
  },
  kpiCompactLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: MOBILE_THEME.colors.textSecondary,
  },
  kpiCompactValue: {
    fontSize: 20,
    fontWeight: "800",
    color: MOBILE_THEME.colors.textPrimary,
  },
  kpiCompactSub: {
    fontSize: 11,
    color: MOBILE_THEME.colors.textMuted,
    marginTop: 1,
  },
  heroEyebrow: {
    fontSize: 10,
    fontWeight: "700",
    color: MOBILE_THEME.colors.periwinkle,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  heroValue: {
    fontSize: 21,
    fontWeight: "800",
    color: "#FFFFFF",
    marginTop: 2,
  },
  heroSubtitle: {
    fontSize: 11,
    color: "rgba(255,255,255,0.68)",
    marginTop: 2,
    marginBottom: 10,
  },
  heroBarTrack: {
    flexDirection: "row",
    height: 8,
    gap: 6,
  },
  heroBarPrimary: {
    backgroundColor: MOBILE_THEME.colors.electricBlue,
    borderRadius: 999,
  },
  heroBarSecondary: {
    backgroundColor: MOBILE_THEME.colors.periwinkle,
    borderRadius: 999,
  },
  warningBox: {
    backgroundColor: MOBILE_THEME.colors.warningSoft,
    borderColor: "#fde68a",
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
  },
  warningText: {
    fontSize: 12,
    color: MOBILE_THEME.colors.warningText,
    lineHeight: 17,
  },
  onboardingCard: {
    marginTop: 10,
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#fde68a",
  },
  onboardingTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: MOBILE_THEME.colors.textPrimary,
    marginBottom: 6,
  },
  onboardingInput: {
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: MOBILE_THEME.colors.borderStrong,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12,
    color: MOBILE_THEME.colors.textPrimary,
    marginBottom: 6,
  },
  onboardingBtn: {
    backgroundColor: MOBILE_THEME.colors.electricBlue,
    borderRadius: MOBILE_THEME.radii.pill,
    paddingVertical: 9,
    alignItems: "center",
  },
  onboardingBtnText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "700",
  },
  onboardingSecondaryBtn: {
    backgroundColor: MOBILE_THEME.colors.canvasBg,
    borderRadius: MOBILE_THEME.radii.pill,
    paddingVertical: 9,
    alignItems: "center",
  },
  onboardingSecondaryBtnText: {
    color: MOBILE_THEME.colors.textPrimary,
    fontSize: 12,
    fontWeight: "700",
  },
  errorBox: {
    backgroundColor: MOBILE_THEME.colors.dangerSoft,
    borderColor: "#fecaca",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  errorText: {
    fontSize: 12,
    color: "#b91c1c",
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
    fontWeight: "800",
    color: MOBILE_THEME.colors.textPrimary,
  },
  refreshBtn: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    backgroundColor: MOBILE_THEME.colors.electricBlueSoft,
    borderRadius: MOBILE_THEME.radii.pill,
  },
  refreshBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: MOBILE_THEME.colors.electricBlue,
  },
  infoBanner: {
    backgroundColor: "#ffffff",
    borderColor: MOBILE_THEME.colors.borderSubtle,
    borderWidth: 1,
    borderRadius: 14,
    padding: 10,
    marginBottom: 10,
  },
  infoBannerText: {
    fontSize: 11,
    color: MOBILE_THEME.colors.textSecondary,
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
    color: MOBILE_THEME.colors.textSecondary,
    marginTop: 10,
  },
  emptyCard: {
    backgroundColor: MOBILE_THEME.colors.surfaceCard,
    borderRadius: MOBILE_THEME.radii.card,
    padding: 20,
    borderWidth: 1,
    borderColor: MOBILE_THEME.colors.borderSubtle,
    marginTop: 12,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: MOBILE_THEME.colors.textPrimary,
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 13,
    color: MOBILE_THEME.colors.textSecondary,
    lineHeight: 19,
  },
  listContent: {
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
    paddingBottom: 24,
  },
  tripCard: {
    backgroundColor: MOBILE_THEME.colors.surfaceCard,
    borderRadius: 20,
    padding: 18,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: MOBILE_THEME.colors.borderSubtle,
    shadowColor: "#10291F",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.045,
    shadowRadius: 10,
    elevation: 2,
  },
  tripCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 4,
  },
  tripTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: "800",
    color: MOBILE_THEME.colors.textPrimary,
    marginRight: 8,
  },
  statusBadge: {
    fontSize: 10,
    fontWeight: "700",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: MOBILE_THEME.radii.pill,
  },
  statusApproved: {
    backgroundColor: MOBILE_THEME.colors.emeraldSoft,
    color: MOBILE_THEME.colors.emeraldText,
  },
  statusInProgress: {
    backgroundColor: MOBILE_THEME.colors.electricBlueSoft,
    color: MOBILE_THEME.colors.electricBlue,
  },
  tripDates: {
    fontSize: 12,
    color: MOBILE_THEME.colors.textSecondary,
    marginBottom: 4,
  },
  tripPurpose: {
    fontSize: 12,
    color: MOBILE_THEME.colors.textSecondary,
    marginBottom: 12,
    lineHeight: 17,
  },
  selectTripBtn: {
    backgroundColor: MOBILE_THEME.colors.electricBlue,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 8,
  },
  selectTripBtnText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "700",
  },
});
