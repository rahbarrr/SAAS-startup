import { NativeIcon } from "../components/NativeIcon";
import { ActionRow } from "../components/ActionRow";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { formatTripDates } from "../services/formatting";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BackHandler,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { VisitAction } from "../components/VisitAction";
import {
  MobileRequestError,
  type FieldTrackMobileApiClient,
  type RawTripDetailResponse,
} from "../services/api";
import {
  clearTripFormDraft,
  loadTripFormDraft,
  saveTripFormDraft,
} from "../services/visitDrafts";
import type { DirectoryScope } from "../services/storeDirectoryCache";
import { clearSavedTripReview, loadTripReview } from "../services/tripReviewCache";
import { validateTripFields } from "../services/tripForm";
import { createThemedStyles } from "../theme";

const decisions = {
  approved: { action: "Approve trip", confirm: "Approve" },
  changes_requested: { action: "Return for changes", confirm: "Request changes" },
  rejected: { action: "Reject trip", confirm: "Reject" },
} as const;
type Decision = keyof typeof decisions;

type Store = Awaited<
  ReturnType<FieldTrackMobileApiClient["listStoresPage"]>
>["items"][number];

export function TripRequestScreen({
  cacheScope,
  client,
  onClose,
  tripId,
  userId,
  canReview,
}: {
  cacheScope: DirectoryScope | null;
  client: FieldTrackMobileApiClient;
  onClose: () => void;
  tripId?: string;
  userId: string;
  canReview: boolean;
}) {
  const { styles, theme } = useStyles();
  const saving = useRef(false);
  const draftScope = JSON.stringify([client.getBaseUrl(), client.getOrgId(), userId]);
  const [draftMessage, setDraftMessage] = useState<string | null>(null);
  const [showFieldErrors, setShowFieldErrors] = useState(false);
  const [fields, setFields] = useState({
    title: "",
    purpose: "",
    startDate: "",
    endDate: "",
  });
  const [pickingStops, setPickingStops] = useState(false);
  const [stores, setStores] = useState<Store[]>([]);
  const [selectedStoreNames, setSelectedStoreNames] = useState<Record<string, string>>(
    {}
  );
  // Only names needed by the bounded selection survive a search.

  const [storeSearch, setStoreSearch] = useState("");
  const [search, setSearch] = useState("");
  const [storeCursor, setStoreCursor] = useState<string | null>(null);
  const [storeRequest, setStoreRequest] = useState<{ cursor?: string }>({});
  const [loadingStores, setLoadingStores] = useState(true);
  const [storeError, setStoreError] = useState<string | null>(null);
  const [stops, setStops] = useState<string[]>([]);
  const [detail, setDetail] = useState<RawTripDetailResponse | null>(null);
  const [editing, setEditing] = useState(false);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [showAudit, setShowAudit] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [savedReview, setSavedReview] = useState(false);
  const backDisabled = busy && (Boolean(detail) || !tripId);
  const goBack = useCallback(() => {
    if (!saving.current && !backDisabled) onClose();
  }, [backDisabled, onClose]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      goBack();
      return true;
    });
    return () => subscription.remove();
  }, [goBack]);

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    setError(null);
    setBusy(true);
    async function load() {
      try {
        if (tripId) {
          const result = await loadTripReview(client, cacheScope, tripId, signal);
          if (signal.aborted) return;
          setDetail(result.detail);
          setSavedReview(result.saved);
        } else {
          const draft = await loadTripFormDraft(draftScope);
          if (!signal.aborted && draft) {
            setFields(draft.fields);
            setStops(draft.stops);
            setDraftMessage("Restored the trip draft saved on this device.");
          }
        }
      } catch (cause) {
        if (!signal.aborted) {
          setDetail(null);
          setSavedReview(false);
          setError(cause instanceof Error ? cause.message : "Could not load trip.");
        }
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    }
    void load();
    return () => request.abort();
  }, [cacheScope, client, detailAttempt, draftScope, tripId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const term = storeSearch.trim();
      if (term !== search) {
        setSearch(term);
        setStores([]);
        setStoreCursor(null);
        setStoreRequest({});
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [search, storeSearch]);

  useEffect(() => {
    if (tripId && !editing) return;
    if (storeSearch.trim() !== search) return;
    const request = new AbortController();
    setLoadingStores(true);
    setStoreError(null);
    void client
      .listStoresPage(storeRequest.cursor, 30, search, request.signal)
      .then((page) => {
        if (request.signal.aborted) return;
        setStores((previous) => {
          if (!storeRequest.cursor) return page.items;
          const byId = new Map(previous.map((store) => [store.id, store]));
          for (const store of page.items) byId.set(store.id, store);
          return [...byId.values()];
        });

        setStoreCursor(page.nextCursor);
      })
      .catch((cause) => {
        if (!request.signal.aborted)
          setStoreError(
            cause instanceof Error ? cause.message : "Could not load stores."
          );
      })
      .finally(() => {
        if (!request.signal.aborted) setLoadingStores(false);
      });
    return () => request.abort();
  }, [client, editing, search, storeRequest, storeSearch, tripId]);

  async function run(action: () => Promise<unknown>, close = true) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
      if (tripId && cacheScope) await clearSavedTripReview(cacheScope, tripId).catch(() => {});
      if (close) onClose();
    } catch (cause) {
      if (tripId && cause instanceof MobileRequestError && [401, 403, 404].includes(cause.status)) {
        if (cacheScope) await clearSavedTripReview(cacheScope, tripId).catch(() => {});
        setDetail(null);
        setEditing(false);
        setDecision(null);
        setNote("");
      }
      setError(cause instanceof Error ? cause.message : "Trip update failed.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const fieldErrors = validateTripFields(fields);
  const trip = detail?.trip;
  const canEdit =
    trip?.ownerUserId === userId &&
    (trip.status === "draft" || trip.status === "changes_requested");
  const reviewing = canReview && trip?.ownerUserId !== userId && trip?.status === "submitted";
  const plannerPath = trip ? "/trips/" + encodeURIComponent(trip.id) : "/trips/new";

  function openPlanner() {
    void Linking.openURL(new URL(plannerPath, client.getBaseUrl()).toString())
      .catch(() => setError("Could not open the trip planner in your browser."));
  }

  function editTrip(current: RawTripDetailResponse) {
    const { title, purpose, startDate, endDate } = current.trip;
    setFields({ title, purpose, startDate, endDate });
    setStops(
      [...current.stops]
        .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
        .map((stop) => stop.storeId)
    );
    setSelectedStoreNames(Object.fromEntries(
      (current.executionStores ?? []).map((store) => [store.id, store.name])
    ));
    setEditing(true);
  }
  useEffect(() => {
    if (!pickingStops) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setPickingStops(false);
      return true;
    });
    return () => back.remove();
  }, [pickingStops]);

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <FlatList
        contentContainerStyle={styles.page}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={6}
        maxToRenderPerBatch={8}
        windowSize={7}
        data={
          pickingStops && storeSearch.trim() === search
            ? stores.filter((store) => !stops.includes(store.id))
            : []
        }
        keyExtractor={(store) => store.id}
        renderItem={({ item: store }) => (
          <ActionRow
            icon="store"
            title={store.name}
            detail={store.city || "Tap to add"}
            label={`Add ${store.name}${store.city ? ` · ${store.city}` : ""}`}
            disabled={busy || stops.length >= 50}
            onPress={() => {
              setSelectedStoreNames((current) => ({
                ...current,
                [store.id]: store.name,
              }));
              setStops((current) =>
                current.includes(store.id) || current.length >= 50
                  ? current
                  : [...current, store.id]
              );
            }}
          />
        )}
        ListHeaderComponent={pickingStops ? (
          <View style={styles.group}>
                  <WorkspaceHeader title="Select stops" context={stops.length + " selected"} onBack={() => setPickingStops(false)} backLabel="Back to trip form" />
                  <TextInput
                    accessibilityLabel="Search stores"
                    placeholder="Store name, city or region"
                    placeholderTextColor={theme.colors.textMuted}
                    style={styles.input}
                    value={storeSearch}
                    onChangeText={setStoreSearch}
                    maxLength={120}
                    autoCorrect={false}
                    returnKeyType="search"
                  />
                  {stops.map((id, index) => {
                    const name =
                      selectedStoreNames[id] ??
                      stores.find((store) => store.id === id)?.name;
                    return (
                      <VisitAction
                        key={id}
                        title={`Remove stop ${index + 1}${name ? ` · ${name}` : ""}`}
                        disabled={busy}
                        onPress={() => {
                          setStops((current) => current.filter((stop) => stop !== id));
                          setSelectedStoreNames(
                            ({ [id]: _removed, ...remaining }) => remaining
                          );
                        }}
                      />
                    );
                  })}
                  {storeSearch.trim() === search &&
                    !loadingStores &&
                    !storeError &&
                    stores.length === 0 && (
                      <Text style={styles.label}>
                        {search ? "No matching stores." : "No stores available."}
                      </Text>
                    )}
          </View>
        ) : (
          <View style={styles.group}>
            <WorkspaceHeader
              title={trip?.title ?? (tripId ? "Trip details" : "New trip request")}
              onBack={backDisabled ? undefined : goBack}
              backLabel={reviewing ? "Back to approvals" : "Back to trips"}
            />
            {error && (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            )}
            {savedReview && (
              <Text accessibilityLiveRegion="polite" style={styles.meta}>
                Showing the last saved trip. Reconnect to make changes.
              </Text>
            )}
            {tripId && (savedReview || (error && !detail)) && (
              <VisitAction
                title="Retry loading trip"
                disabled={busy}
                onPress={() => setDetailAttempt((value) => value + 1)}
              />
            )}
            {busy && tripId && !detail ? (
              <View accessible accessibilityLabel="Loading trip" style={styles.tripSummary}>
                <View style={styles.skeletonStatus} />
                <View style={styles.skeletonDetails} />
                {[1, 2].map((index) => (
                  <View key={index} style={styles.stopRow}>
                    <View style={styles.stopIcon} />
                    <View style={styles.skeletonStop} />
                  </View>
                ))}
              </View>
            ) : busy ? (
              <Text accessibilityLiveRegion="polite" style={styles.meta}>Working…</Text>
            ) : null}
            {trip && detail && !editing ? (
              <>
                <View style={styles.tripSummary}>
                  <View style={styles.inline}>
                    <NativeIcon name="history" color={theme.colors.primary} size={16} />
                    <Text style={styles.status}>
                      {trip.status === "submitted" ? "Pending review" : trip.status.replaceAll("_", " ")}
                    </Text>
                  </View>
                  <Text style={styles.meta}>
                    {[formatTripDates(trip.startDate, trip.endDate), trip.destinationCity]
                      .filter(Boolean).join(" · ")}
                  </Text>
                  <Text style={styles.body}>{trip.purpose}</Text>
                  {trip.decisionNote ? <Text style={styles.body}>{trip.decisionNote}</Text> : null}
                </View>
                <View>
                  <Text accessibilityRole="header" style={styles.sectionTitle}>
                    {reviewing ? "Requested stops" : "Itinerary"}
                  </Text>
                  {detail.stops.map((stop) => {
                    const store = detail.executionStores?.find((item) => item.id === stop.storeId);
                    const location = [store?.addressLine1, store?.city].filter(Boolean).join(" · ");
                    return (
                      <View key={stop.id} style={styles.stopRow}>
                        <View style={styles.stopIcon}>
                          <NativeIcon name="store" color={theme.colors.primary} size={18} />
                        </View>
                        <View style={styles.stopInfo}>
                          <Text style={styles.bodyStrong}>
                            {store?.name ?? selectedStoreNames[stop.storeId] ?? `Stop ${stop.sequenceNumber}`}
                          </Text>
                          <Text style={styles.meta}>
                            {[location, reviewing ? null : stop.status].filter(Boolean).join(" · ") ||
                              "Location unavailable"}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </View>
                {canEdit && (
                  <VisitAction
                    title="Edit itinerary"
                    disabled={busy || savedReview}
                    onPress={() => editTrip(detail)}
                  />
                )}
                {trip.ownerUserId === userId &&
                  (trip.status === "draft" || trip.status === "changes_requested") && (
                    <VisitAction
                      disabled={busy || savedReview}
                      primary
                      title="Submit for approval"
                      onPress={() => void run(() => client.submitTrip(trip.id))}
                    />
                  )}
                {reviewing && !savedReview && (
                  decision ? (
                    <View style={styles.tripSummary}>
                      <Text accessibilityRole="header" style={styles.sectionTitle}>
                        {decisions[decision].action}
                      </Text>
                      <TextInput
                        style={styles.input}
                        accessibilityLabel="Decision note"
                        placeholder={decision === "approved" ? "Decision note (optional)" : "Decision reason (required)"}
                        placeholderTextColor={theme.colors.textMuted}
                        value={note}
                        onChangeText={setNote}
                        editable={!busy}
                        maxLength={1000}
                      />
                      <View style={styles.actions}>
                        <VisitAction
                          title={decisions[decision].confirm}
                          primary
                          disabled={busy || (decision !== "approved" && note.trim().length < 3)}
                          onPress={() => void run(() =>
                            client.decideTrip(trip.id, decision, note, trip.submittedAt)
                          )}
                        />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityState={{ disabled: busy }}
                          disabled={busy}
                          style={styles.textAction}
                          onPress={() => { setDecision(null); setNote(""); }}
                        >
                          <Text style={styles.actionText}>Cancel decision</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : (
                    <View style={styles.tripSummary}>
                      <View style={styles.actions}>
                        <VisitAction primary title={decisions.approved.action} disabled={busy}
                          onPress={() => setDecision("approved")} />
                      </View>
                      <View style={styles.actions}>
                        {(["changes_requested", "rejected"] as const).map((choice) => (
                          <Pressable key={choice} accessibilityRole="button"
                            accessibilityState={{ disabled: busy }} disabled={busy}
                            style={styles.textAction} onPress={() => setDecision(choice)}>
                            <Text style={styles.actionText}>{decisions[choice].action}</Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  )
                )}
                <View style={styles.actions}>
                  <Pressable accessibilityRole="button" style={styles.textAction}
                    onPress={openPlanner}>
                    <Text style={styles.actionText}>Open map and schedule planner</Text>
                  </Pressable>
                  {!!detail.auditEvents?.length && (
                    <Pressable accessibilityRole="button" accessibilityState={{ expanded: showAudit }}
                      style={styles.textAction} onPress={() => setShowAudit((value) => !value)}>
                      <Text style={styles.actionText}>{showAudit ? "Hide trip activity" : "Trip activity"}</Text>
                    </Pressable>
                  )}
                </View>
                {showAudit && detail.auditEvents?.map((event) => (
                  <Text key={event.id} style={styles.meta}>
                    {event.eventType.replaceAll("_", " ")} · {new Date(event.createdAt).toLocaleDateString()} {event.note}
                  </Text>
                ))}
              </>
            ) : (
              (!tripId || editing) && (
                <>
                  <Pressable accessibilityRole="button" style={styles.textAction} onPress={openPlanner}>
                    <Text style={styles.actionText}>Open map and schedule planner</Text>
                  </Pressable>
                  {(
                    [
                      ["title", "Trip title"],
                      ["purpose", "Purpose"],
                      ["startDate", "Start date (YYYY-MM-DD)"],
                      ["endDate", "End date (YYYY-MM-DD)"],
                    ] as const
                  ).map(([key, label]) => (
                    <View key={key}>
                      <Text style={styles.label}>{label}</Text>
                      <TextInput
                        accessibilityLabel={label}
                        editable={!busy}
                        autoCapitalize={key.endsWith("Date") ? "none" : "sentences"}
                        multiline={key === "purpose"}
                        maxLength={key === "title" ? 160 : key === "purpose" ? 1000 : 10}
                        value={fields[key]}
                        style={styles.input}
                        onChangeText={(value) =>
                          setFields((current) => ({ ...current, [key]: value }))
                        }
                      />
                      {showFieldErrors && fieldErrors[key] && (
                        <Text accessibilityRole="alert" style={styles.error}>
                          {fieldErrors[key]}
                        </Text>
                      )}
                    </View>
                  ))}
                  <ActionRow
                    icon="store"
                    title={stops.length ? "Select stops · " + stops.length + " selected" : "Select stops"}
                    onPress={() => setPickingStops(true)}
                    disabled={busy}
                  />
                </>
              )
            )}
          </View>
        )}
        ListFooterComponent={
          !tripId || editing ? (
            <View style={styles.group}>
              {pickingStops && storeError && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {storeError}
                </Text>
              )}
              {pickingStops && (loadingStores ||
              storeSearch.trim() !== search ||
              storeError ||
              storeCursor) ? (
                <VisitAction
                  title={
                    loadingStores || storeSearch.trim() !== search
                      ? "Loading stores…"
                      : storeError
                        ? "Retry loading stores"
                        : "Load more stores"
                  }
                  disabled={loadingStores || storeSearch.trim() !== search || busy}
                  onPress={() => {
                    setLoadingStores(true);
                    setStoreRequest({
                      cursor: storeError
                        ? storeRequest.cursor
                        : (storeCursor ?? undefined),
                    });
                  }}
                />
              ) : null}
              {pickingStops && <VisitAction title="Done" primary onPress={() => setPickingStops(false)} />}
              {!pickingStops && !tripId && !detail && (
                <>
                  <ActionRow
                    icon="trips"
                    title="Save unfinished draft on device"
                    disabled={busy}
                    onPress={() =>
                      void run(async () => {
                        await saveTripFormDraft(draftScope, { fields, stops });
                        setDraftMessage(
                          "Saved on this device. Reopen New trip request to continue."
                        );
                      }, false)
                    }
                  />
                  {draftMessage && (
                    <Text accessibilityLiveRegion="polite" style={styles.label}>
                      {draftMessage}
                    </Text>
                  )}
                </>
              )}
              {!pickingStops && <VisitAction
                primary
                title="Save trip draft"
                disabled={busy || !fields.title.trim() || stops.length === 0}
                onPress={() => {
                  setShowFieldErrors(true);
                  if (Object.keys(fieldErrors).length) return;
                  void run(async () => {
                    const saved = await client.saveTripDraft(
                      {
                        ...fields,
                        ...(trip?.startLocation
                          ? { startLocation: trip.startLocation }
                          : {}),
                        ...(trip?.destinationCity
                          ? { destinationCity: trip.destinationCity }
                          : {}),
                        stops: stops.map((storeId, index) => ({
                          storeId,
                          sequenceNumber: index + 1,
                          plannedAt: detail?.stops.find((s) => s.storeId === storeId)
                            ?.plannedAt,
                          serviceMinutes: detail?.stops.find((s) => s.storeId === storeId)
                            ?.serviceMinutes,
                        })),
                      },
                      trip?.id
                    );
                    setDetail(saved);
                    setEditing(false);
                    if (!tripId) {
                      try {
                        await clearTripFormDraft(draftScope);
                      } catch {
                        setError(
                          "Trip saved to the server. The old device draft could not be cleared."
                        );
                      }
                    }
                  }, false);
                }}
              />}
            </View>
          ) : undefined
        }
      />
    </KeyboardAvoidingView>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    container: { flex: 1 },
    page: {
      padding: 20,
      paddingBottom: 32,
      gap: 12,
      width: "100%",
      maxWidth: 720,
      alignSelf: "center",
    },
    group: { gap: 12 },
    tripSummary: { gap: theme.space.sm },
    inline: { flexDirection: "row", alignItems: "center", gap: theme.space.sm },
    status: { color: theme.colors.primary, fontWeight: "600", flexShrink: 1 },
    body: { color: theme.colors.textPrimary, fontSize: theme.type.body },
    bodyStrong: { color: theme.colors.textPrimary, fontSize: theme.type.body, fontWeight: "600" },
    meta: { color: theme.colors.textSecondary, fontSize: theme.type.supporting },
    sectionTitle: {
      color: theme.colors.textPrimary, fontSize: theme.type.section, fontWeight: "700",
    },
    stopRow: {
      flexDirection: "row", alignItems: "center", minHeight: 52, gap: theme.space.md,
      paddingVertical: theme.space.sm, borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSubtle,
    },
    stopIcon: {
      width: 36, height: 36, alignItems: "center", justifyContent: "center",
      borderRadius: theme.radii.input, backgroundColor: theme.colors.primarySoft,
    },
    stopInfo: { flex: 1, gap: 2 },
    skeletonStatus: { height: 16, width: 96, backgroundColor: theme.colors.primarySoft },
    skeletonDetails: { height: 36, width: "65%", backgroundColor: theme.colors.primarySoft },
    skeletonStop: { height: 32, width: "65%", backgroundColor: theme.colors.primarySoft },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.sm },
    textAction: { minHeight: theme.control.target, justifyContent: "center", padding: theme.space.sm },
    actionText: { color: theme.colors.link, fontSize: theme.type.supporting, fontWeight: "600" },
    label: { fontWeight: "600", color: theme.colors.textPrimary },
    input: {
      minHeight: 48,
      borderWidth: 1,
      borderColor: theme.colors.borderStrong,
      backgroundColor: theme.colors.surfaceCard,
      color: theme.colors.textPrimary,
      borderRadius: 8,
      padding: 8,
    },
    error: { color: theme.colors.dangerText },
  })
);
