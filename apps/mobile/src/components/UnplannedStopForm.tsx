import { randomUUID } from "expo-crypto";
import { useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import type { FieldTrackMobileApiClient } from "../services/api";
import { queueVisitOperation, syncVisitOperations } from "../services/visitOutbox";
import { createThemedStyles } from "../theme";
import { ActionSheet } from "./ActionSheet";
import { VisitEvidence } from "./VisitEvidence";
import { VisitAction } from "./VisitAction";

const categories = ["customer", "hotel", "restaurant", "transport", "other"] as const;

export function UnplannedStopForm({
  scope,
  tripId,
  client,
  userId,
}: {
  scope: string;
  tripId: string;
  userId: string;
  client: FieldTrackMobileApiClient;
}) {
  const { styles } = useStyles();
  const [savedStopId, setSavedStopId] = useState<string>();
  const [visible, setVisible] = useState(false);
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [category, setCategory] = useState<(typeof categories)[number]>("other");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const savingRef = useRef(false);

  function close() {
    if (savingRef.current) return;
    setVisible(false);
    setSavedStopId(undefined);
    setName("");
    setReason("");
    setCategory("other");
    setError(undefined);
  }

  async function save() {
    if (savingRef.current || !name.trim() || reason.trim().length < 3) return;
    savingRef.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const stopId = randomUUID();
      await queueVisitOperation(scope, `unplanned-stop:${stopId}`, tripId, {
        kind: "unplanned-stop",
        stop: {
          stopId,
          name: name.trim(),
          category,
          reason: reason.trim(),
          deviceRecordedAt: new Date().toISOString(),
        },
      });
      setSavedStopId(stopId);
      void syncVisitOperations(scope, client).catch(() => {});
    } catch {
      setError("Could not save the stop on this device. Try again.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <VisitAction title="Add unplanned stop" onPress={() => setVisible(true)} />
      <ActionSheet visible={visible} onClose={close}>
        <Text accessibilityRole="header" style={styles.heading}>
          Add unplanned stop
        </Text>
        {savedStopId ? (
          <>
            <Text style={styles.label}>Stop saved. You can attach a photo or PDF.</Text>
            <VisitEvidence
              client={client}
              tripId={tripId}
              userId={userId}
              visitId={savedStopId}
              unplannedStopId={savedStopId}
            />
            <VisitAction title="Done" onPress={close} />
          </>
        ) : (
          <>
            <Text style={styles.label}>Stop name</Text>
            <TextInput
              accessibilityLabel="Stop name"
              style={styles.input}
              editable={!saving}
              value={name}
              maxLength={120}
              onChangeText={setName}
            />
            <Text style={styles.label}>Category</Text>
            <View accessibilityRole="radiogroup" style={styles.categories}>
              {categories.map((option) => (
                <VisitAction
                  key={option}
                  title={option[0]?.toUpperCase() + option.slice(1)}
                  checked={category === option}
                  disabled={saving}
                  onPress={() => setCategory(option)}
                />
              ))}
            </View>
            <Text style={styles.label}>Reason for the stop</Text>
            <TextInput
              accessibilityLabel="Reason for the stop"
              style={styles.input}
              editable={!saving}
              value={reason}
              maxLength={1000}
              onChangeText={setReason}
              multiline
            />
            {error && (
              <Text accessibilityRole="alert" style={styles.label}>
                {error}
              </Text>
            )}
            <VisitAction
              title={saving ? "Saving…" : "Save stop"}
              primary
              disabled={saving || !name.trim() || reason.trim().length < 3}
              onPress={() => void save()}
            />
            <VisitAction title="Cancel" disabled={saving} onPress={close} />
          </>
        )}
      </ActionSheet>
    </>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    heading: {
      color: theme.colors.textPrimary,
      fontSize: theme.type.screen,
      fontWeight: "600",
    },
    label: { color: theme.colors.textPrimary, marginTop: theme.space.md },
    input: {
      borderColor: theme.colors.borderSubtle,
      borderWidth: 1,
      borderRadius: 10,
      padding: 10,
      color: theme.colors.textPrimary,
      marginVertical: theme.space.md,
    },
    categories: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  })
);
