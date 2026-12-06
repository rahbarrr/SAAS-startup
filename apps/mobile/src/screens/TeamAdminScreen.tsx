import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { VisitAction } from "../components/VisitAction";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { FieldTrackMobileApiClient, type MobileTeamMember } from "../services/api";
import { createThemedStyles } from "../theme";
import type { MobileAuthSession } from "../types";

export const teamRoleLabels = {
  admin: "Administrator",
  manager: "Manager",
  field_employee: "Field employee",
} as const;

export function TeamAdminScreen({
  session,
  member,
  onBack,
  onSaved,
}: {
  session: MobileAuthSession;
  member?: MobileTeamMember;
  onBack: () => void;
  onSaved: (member: MobileTeamMember) => Promise<void>;
}) {
  const { theme, styles } = useStyles();
  const client = useMemo(
    () =>
      new FieldTrackMobileApiClient({
        orgId: session.activeOrgId ?? "",
        baseUrl: session.baseUrl,
        authToken: session.accessToken,
      }),
    [session.activeOrgId, session.baseUrl, session.accessToken]
  );
  const [role, setRole] = useState<MobileTeamMember["role"]>(
    member?.role ?? "field_employee"
  );
  const [status, setStatus] = useState(member?.status ?? "active");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [invitation, setInvitation] =
    useState<Awaited<ReturnType<FieldTrackMobileApiClient["inviteTeamMember"]>>>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const roles = member
    ? (["field_employee", "manager", "admin"] as const)
    : (["field_employee", "manager"] as const);

  const [managerId, setManagerId] = useState(member?.managerUserId ?? null);
  const [managerRole, setManagerRole] = useState<"manager" | "admin">();
  const [managerName, setManagerName] = useState<string>();
  const [candidates, setCandidates] =
    useState<Awaited<ReturnType<FieldTrackMobileApiClient["listTeamPage"]>>>();
  const [candidateError, setCandidateError] = useState<string>();
  const [managerCursor, setManagerCursor] = useState<string>();
  const [candidateRetry, setCandidateRetry] = useState(0);
  useEffect(() => {
    if (!managerRole) return;
    const request = new AbortController();
    setCandidateError(undefined);
    void client
      .listTeamPage(managerCursor, request.signal, {
        role: managerRole,
        status: "active",
      })
      .then((page) => {
        if (request.signal.aborted) return;
        const items = page.items.filter(({ userId }) => userId !== member?.userId);
        setCandidates((previous) => ({
          ...page,
          items: managerCursor && previous ? [...previous.items, ...items] : items,
        }));
      })
      .catch((cause: unknown) => {
        if (!request.signal.aborted)
          setCandidateError(
            cause instanceof Error ? cause.message : "Could not load eligible managers."
          );
      });
    return () => request.abort();
  }, [candidateRetry, client, managerCursor, managerRole, member?.userId]);

  async function save() {
    if (
      running.current ||
      invitation ||
      (!member && role === "admin") ||
      member?.userId === session.user.id
    )
      return;
    running.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (member) {
        const updated = await client.updateTeamMember({
          userId: member.userId,
          role: role === member.role ? undefined : role,
          status: status === member.status || status === "invited" ? undefined : status,
          managerUserId:
            managerId === (member.managerUserId ?? null) ? undefined : managerId,
        });
        await onSaved({ ...member, ...updated });
      } else if (role !== "admin") {
        setInvitation(await client.inviteTeamMember(email.trim(), role));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the change.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior="height" style={styles.screen}>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <WorkspaceHeader
          title={member ? "Edit member access" : "Invite team member"}
          context={member?.fullName ?? undefined}
          onBack={busy ? undefined : onBack}
          backLabel="Back to team"
        />
        {!member && (
          <View style={styles.field}>
            <Text style={styles.label}>Work email</Text>
            <TextInput
              accessibilityLabel="Invitee work email"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
              editable={!busy && !invitation}
              style={styles.input}
              maxLength={254}
            />
          </View>
        )}
        <Text accessibilityRole="header" style={styles.label}>
          Role
        </Text>
        <View accessibilityRole="radiogroup" style={styles.choices}>
          {roles.map((value) => (
            <VisitAction
              key={value}
              title={teamRoleLabels[value]}
              checked={role === value}
              disabled={busy || !!invitation}
              onPress={() => setRole(value)}
            />
          ))}
        </View>
        {member && member.status !== "invited" && (
          <>
            <Text accessibilityRole="header" style={styles.label}>
              Access
            </Text>
            <View accessibilityRole="radiogroup" style={styles.choices}>
              <VisitAction
                title="Active"
                checked={status === "active"}
                disabled={busy}
                onPress={() => setStatus("active")}
              />
              <VisitAction
                title="Deactivated"
                checked={status === "deactivated"}
                disabled={busy}
                onPress={() => setStatus("deactivated")}
              />
            </View>
          </>
        )}
        {member && (
          <>
            <Text accessibilityRole="header" style={styles.label}>
              Assigned manager
            </Text>
            <Text style={styles.support}>
              {managerId ? (managerName ?? "Current assignment") : "Unassigned"}
            </Text>
            <View style={styles.choices}>
              {(["manager", "admin"] as const).map((value) => (
                <VisitAction
                  key={value}
                  title={value === "manager" ? "Find manager" : "Find administrator"}
                  checked={managerRole === value}
                  disabled={busy}
                  onPress={() => {
                    setCandidates(undefined);
                    setManagerCursor(undefined);
                    setManagerRole(managerRole === value ? undefined : value);
                  }}
                />
              ))}
              {managerId && (
                <VisitAction
                  title="Clear assignment"
                  disabled={busy}
                  onPress={() => {
                    setManagerId(null);
                    setManagerName(undefined);
                    setManagerRole(undefined);
                  }}
                />
              )}
            </View>
            {managerRole && (
              <>
                {candidateError ? (
                  <>
                    <Text accessibilityRole="alert" style={styles.error}>
                      {candidateError}
                    </Text>
                    <VisitAction
                      title="Retry managers"
                      onPress={() => setCandidateRetry((value) => value + 1)}
                    />
                  </>
                ) : !candidates ? (
                  <Text accessibilityLiveRegion="polite" style={styles.support}>
                    Loading eligible members…
                  </Text>
                ) : (
                  <View style={styles.choices}>
                    {candidates.items.map((entry) => (
                      <VisitAction
                        key={entry.id}
                        title={
                          entry.fullName ||
                          `${teamRoleLabels[entry.role]} · ${entry.userId.slice(0, 8)}`
                        }
                        checked={managerId === entry.userId}
                        disabled={busy}
                        onPress={() => {
                          setManagerId(entry.userId);
                          setManagerName(entry.fullName || teamRoleLabels[entry.role]);
                          setManagerRole(undefined);
                          setManagerCursor(undefined);
                          setCandidates(undefined);
                        }}
                      />
                    ))}
                    {candidates.nextCursor && (
                      <VisitAction
                        title="Load more eligible members"
                        disabled={managerCursor === candidates.nextCursor}
                        onPress={() =>
                          setManagerCursor(candidates.nextCursor ?? undefined)
                        }
                      />
                    )}
                    {!candidates.items.length && !candidates.nextCursor && (
                      <Text style={styles.support}>No eligible members.</Text>
                    )}
                  </View>
                )}
              </>
            )}
          </>
        )}
        {error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        {invitation ? (
          <>
            <Text accessibilityLiveRegion="polite" style={styles.support}>
              {invitation.emailDelivery?.provider === "smtp" &&
              invitation.emailDelivery.delivered
                ? "Invitation reached the configured test inbox."
                : invitation.emailDelivery?.delivered
                  ? "The email provider accepted the invitation."
                  : "Invitation created. Share the link with the invitee."}
            </Text>
            <VisitAction
              title="Share invitation"
              onPress={() => {
                const url = new URL("/signup", session.baseUrl);
                url.searchParams.set("invite_token", invitation.inviteToken);
                void Share.share({ message: url.toString() }).catch(() =>
                  setError("Could not open sharing.")
                );
              }}
            />
          </>
        ) : (
          <VisitAction
            title={
              busy ? "Saving…" : member ? "Save access changes" : "Create invitation"
            }
            primary
            disabled={
              busy ||
              (member
                ? role === member.role &&
                  status === member.status &&
                  managerId === (member.managerUserId ?? null)
                : !email.trim())
            }
            onPress={() => {
              if (member && status === "deactivated" && member.status !== status) {
                Alert.alert(
                  "Deactivate access?",
                  "This member will lose access to this workspace.",
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Deactivate",
                      style: "destructive",
                      onPress: () => void save(),
                    },
                  ]
                );
              } else void save();
            }}
          />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    screen: { flex: 1 },
    page: { width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 12 },
    field: { gap: 4 },
    choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    label: { color: theme.colors.textPrimary, fontSize: 16, fontWeight: "600" },
    support: { color: theme.colors.textSecondary, fontSize: 15 },
    error: { color: theme.colors.dangerText, fontSize: 14 },
    input: {
      backgroundColor: theme.colors.surfaceCard,
      color: theme.colors.textPrimary,
      borderColor: theme.colors.borderStrong,
      borderWidth: 1,
      minHeight: 48,
      borderRadius: theme.radii.input,
      paddingHorizontal: 12,
      fontSize: 16,
    },
  })
);
