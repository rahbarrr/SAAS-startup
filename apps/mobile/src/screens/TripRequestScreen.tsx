import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { formatTripDates } from "../services/formatting";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BackHandler,
  KeyboardAvoidingView,
  Linking,
  Platform,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { VisitAction } from "../components/VisitAction";
import type { FieldTrackMobileApiClient, RawTripDetailResponse } from "../services/api";
import {
  clearTripFormDraft,
  loadTripFormDraft,
  saveTripFormDraft,
} from "../services/visitDrafts";
import { validateTripFields } from "../services/tripForm";
import { createThemedStyles } from "../theme";

type Store = Awaited<
  ReturnType<FieldTrackMobileApiClient["listStoresPage"]>
>["items"][number];

export function TripRequestScreen({
  client,
  onClose,
  tripId,
  userId,
  canReview,
}: {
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
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [detailAttempt, setDetailAttempt] = useState(0);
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
    let current = true;
    setError(null);
    setBusy(true);
    async function load() {
      try {
        if (tripId) {
          const result = await client.getTripReview(tripId);
          if (current) setDetail(result);
        } else {
          const draft = await loadTripFormDraft(draftScope);
          if (current && draft) {
            setFields(draft.fields);
            setStops(draft.stops);
            setDraftMessage("Restored the trip draft saved on this device.");
          }
        }
      } catch (cause) {
        if (current)
          setError(cause instanceof Error ? cause.message : "Could not load trip.");
      } finally {
        if (current) setBusy(false);
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, [client, detailAttempt, draftScope, tripId]);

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
      if (close) onClose();
    } catch (cause) {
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
  function editTrip(current: RawTripDetailResponse) {
    const { title, purpose, startDate, endDate } = current.trip;
    setFields({ title, purpose, startDate, endDate });
    setStops(
      [...current.stops]
        .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
        .map((stop) => stop.storeId)
    );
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
          <VisitAction
            title={`Add ${store.name}${store.city ? ` · ${store.city}` : ""}`}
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
            <VisitAction title="Back to trips" onPress={goBack} disabled={backDisabled} />
            <VisitAction
              title="Open map and schedule planner"
              onPress={() => {
                const path = tripId
                  ? "/trips/" + encodeURIComponent(tripId)
                  : "/trips/new";
                void Linking.openURL(new URL(path, client.getBaseUrl()).toString()).catch(
                  () => setError("Could not open the trip planner in your browser.")
                );
              }}
            />

            <Text accessibilityRole="header" style={styles.heading}>
              {trip?.title ?? (tripId ? "Trip details" : "New trip request")}
            </Text>
            {error && (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            )}
            {error && tripId && !detail && (
              <VisitAction
                title="Retry loading trip"
                disabled={busy}
                onPress={() => setDetailAttempt((value) => value + 1)}
              />
            )}
            {busy && <Text>Loading…</Text>}
            {trip && detail && !editing ? (
              <>
                <Text style={styles.label}>{trip.status.replaceAll("_", " ")}</Text>
                <Text>{formatTripDates(trip.startDate, trip.endDate)}</Text>
                <Text>{trip.purpose}</Text>
                {trip.decisionNote ? <Text>{trip.decisionNote}</Text> : null}
                {detail.stops.map((stop) => (
                  <Text key={stop.id}>
                    {stop.sequenceNumber}.{" "}
                    {stores.find((store) => store.id === stop.storeId)?.name ?? "Store"} ·{" "}
                    {stop.status}
                  </Text>
                ))}
                {detail.auditEvents?.map((event) => (
                  <Text key={event.id}>
                    {event.eventType.replaceAll("_", " ")} ·{" "}
                    {new Date(event.createdAt).toLocaleDateString()} {event.note}
                  </Text>
                ))}
                {canEdit && (
                  <VisitAction
                    title="Edit itinerary"
                    disabled={busy}
                    onPress={() => editTrip(detail)}
                  />
                )}
                {trip.ownerUserId === userId &&
                  (trip.status === "draft" || trip.status === "changes_requested") && (
                    <VisitAction
                      disabled={busy}
                      primary
                      title="Submit for approval"
                      onPress={() => void run(() => client.submitTrip(trip.id))}
                    />
                  )}
                {canReview &&
                  trip.ownerUserId !== userId &&
                  trip.status === "submitted" && (
                    <>
                      <TextInput
                        style={styles.input}
                        accessibilityLabel="Decision note"
                        placeholder="Decision note"
                        value={note}
                        onChangeText={setNote}
                        maxLength={1000}
                      />
                      <VisitAction
                        title="Approve"
                        disabled={busy}
                        onPress={() =>
                          void run(() =>
                            client.decideTrip(trip.id, "approved", note, trip.submittedAt)
                          )
                        }
                      />
                      <VisitAction
                        title="Reject"
                        disabled={busy || note.trim().length < 3}
                        onPress={() =>
                          void run(() =>
                            client.decideTrip(trip.id, "rejected", note, trip.submittedAt)
                          )
                        }
                      />
                      <VisitAction
                        title="Request changes"
                        disabled={busy || note.trim().length < 3}
                        onPress={() =>
                          void run(() =>
                            client.decideTrip(
                              trip.id,
                              "changes_requested",
                              note,
                              trip.submittedAt
                            )
                          )
                        }
                      />
                    </>
                  )}
              </>
            ) : (
              (!tripId || editing) && (
                <>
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
                  <VisitAction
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
                  <VisitAction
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
    heading: { fontSize: 26, fontWeight: "600", color: theme.colors.textPrimary },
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
