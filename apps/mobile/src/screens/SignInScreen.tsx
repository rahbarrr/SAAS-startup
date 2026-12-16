import { googleSignIn, supportsGoogleSignIn } from "../services/googleSignIn";
import * as Browser from "expo-web-browser";
import { VisitAction } from "../components/VisitAction";
import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  NativeModules,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  MobileAuthService,
  normalizeApiBaseUrl,
  resolveDefaultApiBaseUrl,
} from "../services/auth";
import { createThemedStyles } from "../theme";
import type { MobileAuthSession } from "../types";

export interface SignInScreenProps {
  initialBaseUrl?: string;
  onSignedIn: (session: MobileAuthSession) => void;
}

export function SignInScreen({
  initialBaseUrl,
  onSignedIn,
}: SignInScreenProps): React.JSX.Element {
  const { styles, theme } = useStyles();
  const submitting = useRef(false);
  const staging = process.env.EXPO_PUBLIC_FIELDTRACK_CHANNEL === "staging";
  const canChangeServer =
    process.env.EXPO_PUBLIC_FIELDTRACK_CHANNEL !== "production" && !staging;
  const [baseUrl, setBaseUrl] = useState(() => {
    if (!canChangeServer) return resolveDefaultApiBaseUrl();
    if (initialBaseUrl) return initialBaseUrl;
    const metroScriptUrl = (
      NativeModules as Record<string, { scriptURL?: string } | undefined>
    )?.SourceCode?.scriptURL;
    return resolveDefaultApiBaseUrl({ metroScriptUrl });
  });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSignIn = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const session = await MobileAuthService.signInWithPassword({
        baseUrl,
        email,
        password,
      });
      onSignedIn(session);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to sign in. Check your work email and password."
      );
      if (canChangeServer) setShowServerConfig(true);
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.keyboardWrapper}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={styles.brandHeader}><Text style={styles.title}>FieldTrack</Text></View>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.cardTitle}>Sign in</Text>

          {errorMessage ? (
            <View
              style={styles.errorBox}
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
            >
              <Text style={styles.errorTitle}>Could not sign in</Text>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Work email</Text>
            <TextInput
              style={styles.input}
              value={email}
              accessibilityLabel="Work email"
              autoComplete="email"
              importantForAutofill="yes"
              onChangeText={setEmail}
              placeholder="name@company.com"
              placeholderTextColor={theme.colors.textMuted}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              editable={!isSubmitting}
            />
          </View>

          <View style={styles.fieldGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Password</Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                accessibilityState={{ disabled: isSubmitting }}
                style={styles.passwordToggle}
                onPress={() => setShowPassword((prev) => !prev)}
                disabled={isSubmitting}
              >
                <Text style={styles.toggleText}>{showPassword ? "Hide" : "Show"}</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.input}
              value={password}
              accessibilityLabel="Password"
              autoComplete="current-password"
              importantForAutofill="yes"
              onChangeText={setPassword}
              placeholder="••••••••"
              placeholderTextColor={theme.colors.textMuted}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!isSubmitting}
            />
          </View>

          <TouchableOpacity
            style={[styles.submitBtn, isSubmitting ? styles.submitBtnDisabled : null]}
            accessibilityRole="button"
            accessibilityState={{ busy: isSubmitting, disabled: isSubmitting }}
            onPress={handleSignIn}
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator color={theme.colors.onPrimary} size="small" />
                <Text style={styles.submitBtnText}>Signing in…</Text>
              </View>
            ) : (
              <Text style={styles.submitBtnText}>Sign in</Text>
            )}
          </TouchableOpacity>
          {!staging && supportsGoogleSignIn(baseUrl) && (
            <VisitAction
              title="Continue with Google"
              disabled={isSubmitting}
              onPress={async () => {
                if (submitting.current) return;
                submitting.current = true;
                setIsSubmitting(true);
                setErrorMessage(null);
                try {
                  const session = await googleSignIn(baseUrl);
                  if (session) onSignedIn(session);
                } catch (error) {
                  setErrorMessage(
                    error instanceof Error ? error.message : "Google sign-in failed."
                  );
                } finally {
                  submitting.current = false;
                  setIsSubmitting(false);
                }
              }}
            />
          )}
          <View style={styles.links}>
          {(
            [
              ["Create account", "/signup"],
              ["Forgot password?", "/forgot-password"],
            ] as const
          ).map(([label, path]) => (
            <TouchableOpacity accessibilityRole="link" style={styles.link} key={path}
              disabled={isSubmitting}
              onPress={async () => {
                try {
                  await Browser.openBrowserAsync(normalizeApiBaseUrl(baseUrl) + path);
                } catch {
                  setErrorMessage(
                    "Could not open the account page. Try again later."
                  );
                }
              }}
            ><Text style={styles.toggleText}>{label}</Text></TouchableOpacity>
          ))}
          </View>
          {canChangeServer && (
            <View style={styles.serverSection}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{
                  expanded: showServerConfig,
                  disabled: isSubmitting,
                }}
                style={styles.serverToggleBtn}
                onPress={() => setShowServerConfig((prev) => !prev)}
                disabled={isSubmitting}
              >
                <Text style={styles.serverToggleText}>
                  Connection settings
                </Text>
              </TouchableOpacity>

              {showServerConfig ? (
                <View style={styles.serverConfigBox}>
                  <Text style={styles.label}>FieldTrack API Base URL</Text>
                  <TextInput
                    style={styles.input}
                    accessibilityLabel="FieldTrack API base URL"
                    autoComplete="off"
                    value={baseUrl}
                    onChangeText={setBaseUrl}
                    placeholder="https://your-app.vercel.app"
                    placeholderTextColor={theme.colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    editable={!isSubmitting}
                  />
                  <Text style={styles.helperText}>
                    Enter the server URL provided by your workspace administrator.
                  </Text>
                </View>
              ) : null}
            </View>
          )}

        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    keyboardWrapper: {
      flex: 1,
      backgroundColor: theme.colors.canvasBg,
    },
    scrollContent: {
      flexGrow: 1,
      paddingHorizontal: 20,
      width: "100%", maxWidth: 540, alignSelf: "center",
      paddingTop: 24,
      paddingBottom: 32,
    },
    brandHeader: { minHeight: 54, paddingHorizontal: 16, justifyContent: "center", backgroundColor: theme.colors.obsidianHero },
    title: { fontSize: 18, fontWeight: "700", color: "#FFFFFF" },
    links: { flexDirection: "row", flexWrap: "wrap", columnGap: 20 },
    link: { minHeight: 48, justifyContent: "center" },
    card: {
      backgroundColor: theme.colors.surfaceCard,
      borderRadius: theme.radii.card,
      paddingVertical: theme.space.md,
      borderWidth: 0,
      borderColor: theme.colors.borderSubtle,
    },
    cardTitle: {
      fontSize: 27,
      fontWeight: "600",
      color: theme.colors.textPrimary,
      marginBottom: 4,
    },
    cardMeta: {
      fontSize: 13,
      color: theme.colors.textSecondary,
      marginBottom: 18,
      lineHeight: 18,
    },
    errorBox: {
      backgroundColor: theme.colors.dangerSoft,
      borderColor: theme.colors.borderStrong,
      borderWidth: 1,
      borderRadius: 12,
      padding: 12,
      marginBottom: 14,
    },
    errorTitle: {
      fontSize: 14,
      fontWeight: "600",
      color: theme.colors.dangerText,
      marginBottom: 2,
    },
    errorText: {
      fontSize: 14,
      color: theme.colors.dangerText,
      lineHeight: 17,
    },
    fieldGroup: {
      marginBottom: 14,
    },
    labelRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    label: {
      fontSize: 13,
      fontWeight: "600",
      color: theme.colors.textPrimary,
      marginBottom: 6,
    },
    passwordToggle: {
      minHeight: 48,
      minWidth: 48,
      justifyContent: "center",
      alignItems: "flex-end",
    },
    toggleText: {
      fontSize: 14,
      fontWeight: "600",
      color: theme.colors.link,
    },
    input: {
      minHeight: theme.control.target,
      borderBottomWidth: 1,
      borderColor: theme.colors.borderStrong,
      borderTopLeftRadius: 4, borderTopRightRadius: 4,
      paddingHorizontal: 14,
      paddingVertical: 11,
      fontSize: 14,
      color: theme.colors.textPrimary,
      backgroundColor: theme.dark ? theme.colors.shellBg : "#F0F5F6",
    },
    serverSection: {
      marginBottom: 18,
      borderTopWidth: 1,
      borderTopColor: theme.colors.borderSubtle,
      paddingTop: 12,
    },
    serverToggleBtn: {
      minHeight: 48,
      justifyContent: "center",
      paddingVertical: 8,
    },
    serverToggleText: {
      fontSize: 14,
      color: theme.colors.textSecondary,
      fontWeight: "600",
    },
    serverUrlPreview: {
      color: theme.colors.link,
      fontWeight: "600",
    },
    serverConfigBox: {
      marginTop: 8,
      backgroundColor: theme.colors.canvasBg,
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.borderSubtle,
    },
    helperText: {
      fontSize: 13,
      color: theme.colors.textSecondary,
      marginTop: 6,
      lineHeight: 16,
    },
    submitBtn: {
      minHeight: theme.control.primary,
      alignSelf: "flex-start", paddingHorizontal: 24,
      backgroundColor: theme.colors.primary,
      borderRadius: theme.radii.pill,
      paddingVertical: 13,
      alignItems: "center",
      justifyContent: "center",
    },
    submitBtnDisabled: {
      opacity: 0.7,
    },
    loadingRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    submitBtnText: {
      color: theme.colors.onPrimary,
      fontSize: 14,
      fontWeight: "600",
    },
  })
);
