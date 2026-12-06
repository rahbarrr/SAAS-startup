import React, { createContext, useContext, useEffect, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as LocalAuth from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from "expo-screen-capture";

import { VisitAction } from "./VisitAction";
import { createThemedStyles } from "../theme";

const key = "fieldtrack_device_lock";
const LockContext = createContext({ enabled: false, toggle: async () => {} });
export const useDeviceLock = () => useContext(LockContext);

export function DeviceLock({ children }: { children: React.ReactNode }) {
  const { styles, theme } = useStyles();
  const [enabled, setEnabled] = useState(false);
  const [locked, setLocked] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const load = async () => {
      const active = (await SecureStore.getItemAsync(key)) === "1";
      if (active && Platform.OS === "android") await preventScreenCaptureAsync(key);
      setEnabled(active);
      setLocked(active);
      setStarted(!active);
      setLoaded(true);
    };
    void load().catch(() => {
      setEnabled(true);
      setError(
        "Could not read device lock settings. Authenticate to open your workspace."
      );
      setLoaded(true);
    });
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") setLocked(true);
    });
    return () => subscription.remove();
  }, [enabled]);
  async function authenticate() {
    const result = await LocalAuth.authenticateAsync({
      promptMessage: "Unlock FieldTrack",
      disableDeviceFallback: false,
    });
    if (!result.success) throw new Error("Device authentication was not completed.");
  }
  async function toggle() {
    if (!enabled && !(await LocalAuth.isEnrolledAsync()))
      throw new Error("Set up biometrics in your device settings first.");
    await authenticate();
    if (!enabled && Platform.OS === "android") await preventScreenCaptureAsync(key);
    try {
      await SecureStore.setItemAsync(key, enabled ? "0" : "1");
    } catch (cause) {
      if (!enabled && Platform.OS === "android")
        await allowScreenCaptureAsync(key).catch(() => {});
      throw cause;
    }
    setEnabled(!enabled);
    setLocked(false);
    if (enabled && Platform.OS === "android") await allowScreenCaptureAsync(key);
  }
  return (
    <LockContext.Provider value={{ enabled, toggle }}>
      {started && (
        <View style={{ flex: 1, display: locked ? "none" : "flex" }}>{children}</View>
      )}
      {!loaded && (
        <View style={styles.loading}>
          <ActivityIndicator
            color={theme.colors.primary}
            accessibilityLabel="Loading device security"
          />
          <Text style={styles.description} accessibilityLiveRegion="polite">
            Checking device security…
          </Text>
        </View>
      )}
      {loaded && locked && (
        <ScrollView contentContainerStyle={styles.screen}>
          <View style={styles.card}>
            <Text accessibilityRole="header" style={styles.title}>
              FieldTrack is locked
            </Text>
            <Text style={styles.description}>
              Use your device authentication to return to your workspace.
            </Text>
            <VisitAction
              primary
              title={busy ? "Authenticating…" : "Unlock workspace"}
              disabled={busy}
              onPress={async () => {
                setBusy(true);
                try {
                  await authenticate();
                  if (Platform.OS === "android") await preventScreenCaptureAsync(key);
                  setStarted(true);
                  setLocked(false);
                  setError("");
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : "Unlock failed.");
                } finally {
                  setBusy(false);
                }
              }}
            />
            {!!error && (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            )}
          </View>
        </ScrollView>
      )}
    </LockContext.Provider>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    loading: {
      flex: 1,
      justifyContent: "center",
      alignItems: "center",
      gap: 12,
      backgroundColor: theme.colors.canvasBg,
    },
    screen: {
      flexGrow: 1,
      justifyContent: "center",
      padding: 24,
      backgroundColor: theme.colors.canvasBg,
    },
    card: {
      width: "100%",
      maxWidth: 480,
      alignSelf: "center",
      padding: 24,
      gap: 16,
      borderRadius: theme.radii.card,
      backgroundColor: theme.colors.surfaceCard,
      borderWidth: 1,
      borderColor: theme.colors.borderSubtle,
    },
    title: {
      fontSize: theme.type.screen,
      fontWeight: "600",
      color: theme.colors.textPrimary,
    },
    description: { fontSize: 16, lineHeight: 24, color: theme.colors.textSecondary },
    error: { color: theme.colors.dangerText, fontSize: 15 },
  })
);
