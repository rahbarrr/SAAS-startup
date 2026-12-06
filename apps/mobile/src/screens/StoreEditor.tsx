import { useEffect, useMemo, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { VisitAction } from "../components/VisitAction";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { FieldTrackMobileApiClient, type RawStoreRecord } from "../services/api";
import { createThemedStyles } from "../theme";
import type { MobileAuthSession } from "../types";

const fields = [
  { key: "name", title: "Store name", limit: 160 },
  { key: "addressLine1", title: "Street address", limit: 200 },
  { key: "city", title: "City", limit: 120 },
  { key: "region", title: "Region", limit: 100 },
  { key: "countryCode", title: "Country code", limit: 2 },
  { key: "latitude", title: "Latitude", limit: 30 },
  { key: "longitude", title: "Longitude", limit: 30 },
] as const;

type Address = Awaited<
  ReturnType<FieldTrackMobileApiClient["findStoreAddresses"]>
>[number];

export function StoreEditor({
  store,
  session,
  onBack,
  onSave,
}: {
  store?: RawStoreRecord;
  session: MobileAuthSession;
  onBack: () => void;
  onSave: (store: RawStoreRecord) => Promise<void>;
}) {
  const { theme, styles } = useStyles();
  const [values, setValues] = useState({
    name: store?.name ?? "",
    addressLine1: store?.addressLine1 ?? "",
    city: store?.city ?? "",
    region: store?.region ?? "",
    countryCode: store?.countryCode ?? "IN",
    latitude: store?.latitude?.toString() ?? "",
    longitude: store?.longitude?.toString() ?? "",
  });
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [lookupEnabled, setLookupEnabled] = useState(false);
  const [lookupStatus, setLookupStatus] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const client = useMemo(
    () =>
      new FieldTrackMobileApiClient({
        orgId: session.activeOrgId ?? "",
        authToken: session.accessToken,
        baseUrl: session.baseUrl,
      }),
    [session.activeOrgId, session.accessToken, session.baseUrl]
  );
  const address = values.addressLine1.trim();
  const city = values.city.trim();
  const countryCode = values.countryCode.trim().toUpperCase();
  const canLookup =
    address.length >= 3 && city.length >= 2 && /^[A-Z]{2}$/.test(countryCode);

  useEffect(() => {
    setAddresses([]);
    if (!lookupEnabled || !canLookup) {
      setLookupStatus("");
      return;
    }
    const request = new AbortController();
    setLookupStatus("Looking up addresses…");
    const timer = setTimeout(() => {
      void client
        .findStoreAddresses(address, city, countryCode, request.signal)
        .then((matches) => {
          if (request.signal.aborted) return;
          setAddresses(matches);
          setLookupStatus(
            matches.length
              ? ""
              : "No matching addresses. You can enter coordinates manually."
          );
        })
        .catch((cause: unknown) => {
          if (!request.signal.aborted)
            setLookupStatus(
              cause instanceof Error ? cause.message : "Could not look up the address."
            );
        });
    }, 450);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [address, canLookup, city, client, countryCode, lookupEnabled]);

  async function save() {
    if (writing.current) return;
    const latitude = values.latitude.trim() ? Number(values.latitude) : null;
    const longitude = values.longitude.trim() ? Number(values.longitude) : null;
    if (
      !values.name.trim() ||
      !address ||
      !city ||
      !values.region.trim() ||
      !/^[A-Z]{2}$/.test(countryCode)
    ) {
      setError(
        "Enter a store name, street address, city, region and two-letter country code."
      );
      return;
    }
    if (
      (latitude === null) !== (longitude === null) ||
      (latitude !== null && !(Math.abs(latitude) <= 90)) ||
      (longitude !== null && !(Math.abs(longitude) <= 180))
    ) {
      setError("Enter valid latitude and longitude together, or leave both blank.");
      return;
    }
    writing.current = true;
    setSaving(true);
    setError("");
    try {
      await onSave(
        await client.saveStore(
          {
            name: values.name.trim(),
            addressLine1: address,
            city,
            region: values.region.trim(),
            countryCode,
            latitude,
            longitude,
          },
          store?.id
        )
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the store.");
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior="height" style={styles.screen}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <WorkspaceHeader
          title={store ? "Edit store" : "Add store"}
          onBack={saving ? undefined : onBack}
          backLabel="Back to stores"
        />
        {fields.map(({ key, title, limit }) => (
          <View key={key} style={styles.field}>
            <Text style={styles.label}>{title}</Text>
            <TextInput
              accessibilityLabel={title}
              value={values[key]}
              editable={!saving}
              style={styles.input}
              onChangeText={(value) =>
                setValues((current) => ({ ...current, [key]: value }))
              }
              maxLength={limit}
              autoCapitalize={key === "countryCode" ? "characters" : "words"}
              keyboardType={
                key === "latitude" || key === "longitude"
                  ? "numbers-and-punctuation"
                  : "default"
              }
            />
          </View>
        ))}
        <VisitAction
          title="Find address coordinates"
          disabled={saving || !canLookup}
          onPress={() => setLookupEnabled(true)}
        />
        {!!lookupStatus && (
          <Text accessibilityLiveRegion="polite" style={styles.support}>
            {lookupStatus}
          </Text>
        )}
        {addresses.map((match) => (
          <Pressable
            key={match.id}
            style={styles.result}
            accessibilityRole="button"
            disabled={saving}
            android_ripple={{ color: theme.colors.primarySoft }}
            onPress={() => {
              setLookupEnabled(false);
              setValues((current) => ({
                ...current,
                addressLine1: match.address,
                city: match.city || current.city,
                latitude: match.latitude?.toString() ?? "",
                longitude: match.longitude?.toString() ?? "",
              }));
            }}
          >
            <Text style={styles.label}>{match.formatted}</Text>
          </Pressable>
        ))}
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        <VisitAction
          title={saving ? "Saving store…" : "Save store"}
          primary
          disabled={saving}
          onPress={() => void save()}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.colors.canvasBg },
    page: { width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 12 },
    field: { gap: 4 },
    label: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: "600" },
    input: {
      borderWidth: 1,
      borderColor: theme.colors.borderStrong,
      borderRadius: theme.radii.input,
      minHeight: theme.control.target,
      paddingHorizontal: 12,
      color: theme.colors.textPrimary,
      backgroundColor: theme.colors.surfaceCard,
      fontSize: 16,
    },
    result: {
      minHeight: theme.control.target,
      justifyContent: "center",
      paddingVertical: 8,
    },
    support: { color: theme.colors.textSecondary, fontSize: 14 },
    error: { color: theme.colors.dangerText, fontSize: 14 },
  })
);
