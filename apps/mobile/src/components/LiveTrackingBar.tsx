import { useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import type { MobileTrip } from "../types";
import type { FieldTrackMobileApiClient } from "../services/api";
import { LiveTrackingManager } from "../services/liveTracking";
import { captureCheckoutLocation } from "../services/checkoutLocation";
import { formatTimestamp } from "../services/formatting";
import { createThemedStyles } from "../theme";
import { VisitAction } from "./VisitAction";

export function LiveTrackingBar({
  trip,
  client,
  employeeId,
}: {
  trip: MobileTrip;
  client: FieldTrackMobileApiClient;
  employeeId: string;
}) {
  const { styles } = useStyles();
  const [state, setState] = useState(LiveTrackingManager.getState);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = LiveTrackingManager.subscribeState(setState);
    return () => {
      mounted.current = false;
      unsubscribe();
      void LiveTrackingManager.stopTracking(undefined, "Left active trip");
    };
  }, []);
  async function enable() {
    if (!mounted.current || pending) return;
    setPending(true);
    setMessage("");
    try {
      await LiveTrackingManager.startTracking(trip, client, employeeId);
      const fix = await captureCheckoutLocation();
      if (fix && mounted.current) await LiveTrackingManager.recordForegroundFix(fix);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not start GPS. Check permissions and try again."
      );
    } finally {
      setPending(false);
    }
  }
  async function stop() {
    const stopped = await LiveTrackingManager.stopTracking(
      undefined,
      "Employee stopped GPS"
    );
    setMessage(
      stopped
        ? "Trip GPS stopped."
        : "Recording stopped. Reopen the app online to confirm session closure."
    );
  }
  const recording = state.isTracking && state.activeTripId === trip.id;
  const detail =
    state.syncStatus === "offline"
      ? "Latest update could not sync."
      : state.lastUpdateAt
        ? "Last confirmed " + formatTimestamp(state.lastUpdateAt)
        : "Waiting for a fresh GPS reading.";
  return (
    <View style={styles.row}>
      <View style={styles.text}>
        <Text style={styles.title}>
          {recording ? "Trip GPS is on" : "Private trip GPS"}
        </Text>
        <Text style={styles.detail} accessibilityLiveRegion="polite">
          {recording
            ? detail
            : message || "Optional for this trip. Stops when you leave this screen."}
        </Text>
      </View>
      <VisitAction
        title={recording ? "Stop GPS" : pending ? "Starting…" : "Start GPS"}
        disabled={pending && !recording}
        onPress={() => {
          if (recording) void stop();
          else
            Alert.alert(
              "Record location for this trip?",
              "FieldTrack will send your precise location to your workspace about once a minute while moving, including in the background. Android may delay updates. Only you can view your GPS samples in FieldTrack. Managers see visit milestones. The retention policy is 90 days. Stop GPS here or leave this trip screen at any time. Nearby reminders are a separate choice.",
              [
                { text: "Cancel", style: "cancel" },
                { text: "Allow trip GPS", onPress: () => void enable() },
              ]
            );
        }}
      />
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 12,
      alignItems: "center",
      paddingVertical: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSubtle,
    },
    text: { flexGrow: 1, flexShrink: 1, flexBasis: 160, gap: 3 },
    title: {
      fontSize: theme.type.body,
      color: theme.colors.textPrimary,
      fontWeight: "600",
    },
    detail: { fontSize: theme.type.supporting, color: theme.colors.textSecondary },
  })
);
