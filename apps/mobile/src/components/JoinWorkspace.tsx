import { useRef, useState } from "react";
import { Keyboard, StyleSheet, Text, TextInput, View } from "react-native";
import { FieldTrackMobileApiClient } from "../services/api";
import { MobileAuthService } from "../services/auth";
import { createThemedStyles } from "../theme";
import type { MobileAuthSession } from "../types";
import { ActionRow } from "./ActionRow";
import { VisitAction } from "./VisitAction";

export function JoinWorkspace({
  session,
  busy,
  setBusy,
  onJoined,
}: {
  session: MobileAuthSession;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onJoined?: (updated: MobileAuthSession) => void;
}) {
  const { styles, theme } = useStyles();
  const [open, setOpen] = useState(!session.organizations.length);
  const [input, setInput] = useState("");
  const [acceptedId, setAcceptedId] = useState("");
  const [joined, setJoined] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);

  async function join() {
    if (busy || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError("");
    Keyboard.dismiss();
    let orgId = acceptedId;
    try {
      if (!orgId) {
        const client = new FieldTrackMobileApiClient({
          baseUrl: session.baseUrl,
          authToken: session.accessToken,
          orgId: "",
        });
        const accepted = await client.acceptInvitation({ token: input });
        orgId = accepted.orgId;
        setAcceptedId(orgId);
        setInput("");
      }
      const updated = await MobileAuthService.refreshOrganizations(session, orgId);
      if (!updated) return;
      setJoined(true);
      setAcceptedId("");
      setOpen(false);
      onJoined?.(updated);
    } catch (cause) {
      setError(
        orgId
          ? "Invitation accepted. Refresh your workspaces when you’re online."
          : cause instanceof Error
            ? cause.message
            : "Could not accept the invitation. Try again."
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={styles.content}>
      {joined && (
        <Text style={styles.message} accessibilityLiveRegion="polite">
          Workspace joined. Select it above to switch.
        </Text>
      )}
      {!open ? (
        <ActionRow
          icon="team"
          title="Join workspace"
          detail="Use an invitation"
          disabled={busy}
          onPress={() => {
            setJoined(false);
            setOpen(true);
          }}
        />
      ) : (
        <>
          {!acceptedId && (
            <>
              <Text style={styles.label}>Invitation link or token</Text>
              <TextInput
                accessibilityLabel="Invitation link or token"
                style={styles.input}
                placeholder="Paste your invitation"
                placeholderTextColor={theme.colors.textMuted}
                secureTextEntry
                autoCorrect={false}
                autoCapitalize="none"
                autoComplete="off"
                importantForAutofill="no"
                editable={!busy}
                value={input}
                onChangeText={(value) => {
                  setInput(value);
                  setError("");
                }}
              />
            </>
          )}
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
          <View style={styles.actions}>
            <VisitAction
              title={
                busy
                  ? "Working…"
                  : acceptedId
                    ? "Refresh workspaces"
                    : "Accept invitation"
              }
              disabled={busy || (!acceptedId && !input.trim())}
              onPress={() => void join()}
              primary
            />
            {!!session.organizations.length && !acceptedId && (
              <VisitAction
                title="Cancel"
                disabled={busy}
                onPress={() => {
                  setInput("");
                  setOpen(false);
                  setError("");
                }}
              />
            )}
          </View>
        </>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    content: { gap: theme.space.sm, marginTop: theme.space.sm },
    label: { fontWeight: "600", color: theme.colors.textPrimary, fontSize: 15 },
    input: {
      minHeight: theme.control.target,
      color: theme.colors.textPrimary,
      fontSize: 16,
      borderColor: theme.colors.borderStrong,
      borderWidth: 1,
      borderRadius: theme.radii.input,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: theme.colors.surfaceCard,
    },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: theme.space.sm },
    message: { color: theme.colors.emeraldText, fontSize: theme.type.supporting },
    error: { color: theme.colors.dangerText, fontSize: theme.type.supporting },
  })
);
