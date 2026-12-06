import { useEffect, useMemo, useState } from "react";
import { Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { VisitAction } from "../components/VisitAction";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { FieldTrackMobileApiClient, MobileRequestError } from "../services/api";
import {
  readWorkspaceSnapshot,
  saveWorkspaceSnapshot,
  type DirectoryScope,
} from "../services/storeDirectoryCache";
import { createThemedStyles } from "../theme";
import type { MobileAuthSession, MobileOrganizationMembership } from "../types";

const resource = "workspace-plan-summary";
type Billing = Awaited<ReturnType<FieldTrackMobileApiClient["getWorkspaceBilling"]>>;

export function WorkspaceSettingsScreen({
  session,
  scope,
  organization,
  onBack,
  onStores,
  onAudit,
}: {
  session: MobileAuthSession;
  scope: DirectoryScope;
  organization: MobileOrganizationMembership["organization"];
  onBack: () => void;
  onStores: () => void;
  onAudit: () => void;
}) {
  const { styles } = useStyles();
  const [expanded, setExpanded] = useState(false);
  const [billing, setBilling] = useState<Billing>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [stale, setStale] = useState(false);
  const [revision, setRevision] = useState(0);
  const client = useMemo(
    () =>
      new FieldTrackMobileApiClient({
        orgId: organization.id,
        baseUrl: session.baseUrl,
        authToken: session.accessToken,
      }),
    [organization.id, session.baseUrl, session.accessToken]
  );

  useEffect(() => {
    if (!expanded) return;
    const request = new AbortController();
    setLoading(true);
    setError(undefined);
    async function load() {
      const saved = await readWorkspaceSnapshot<Billing>(scope, resource).catch(
        () => null
      );
      if (request.signal.aborted) return;
      if (saved) {
        setBilling(saved);
        setStale(true);
      }
      try {
        const summary = await client.getWorkspaceBilling(request.signal);
        if (request.signal.aborted) return;
        setBilling(summary);
        setStale(false);
        void saveWorkspaceSnapshot(scope, resource, summary).catch(() => {});
      } catch (cause) {
        if (request.signal.aborted) return;
        if (
          cause instanceof MobileRequestError &&
          [401, 403, 404].includes(cause.status)
        ) {
          setBilling(undefined);
          setStale(false);
          void saveWorkspaceSnapshot(scope, resource, null).catch(() => {});
        }
        setError("Could not load subscription details.");
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => request.abort();
  }, [client, expanded, revision, scope]);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <WorkspaceHeader
        title="Workspace settings"
        onBack={onBack}
        backLabel="Back to settings and profile"
      />
      <View style={styles.section}>
        <Text style={styles.heading} accessibilityRole="header">
          Company
        </Text>
        <Fact label="Name" value={organization.name} />
        <Fact label="Workspace slug" value={organization.slug} />
        {organization.status && <Fact label="Status" value={organization.status} />}
      </View>
      <View style={styles.section}>
        <Text style={styles.heading} accessibilityRole="header">
          Workflow and privacy
        </Text>
        <Fact
          label="Trip decisions"
          value="Trip owners cannot approve their own requests."
        />
        <Fact
          label="Visit location"
          value="Store arrivals are verified during authorized trips. Check-in requires a fresh location."
        />
        <VisitAction title="Manage stores" onPress={onStores} />
      </View>
      <View style={styles.section}>
        <Text style={styles.heading} accessibilityRole="header">
          Security
        </Text>
        <Fact
          label="Workspace access"
          value="Members see the records allowed by their role."
        />
        <Fact
          label="Visit evidence"
          value="Attachments are private and use time-limited links."
        />
        <VisitAction title="View audit history" onPress={onAudit} />
      </View>
      <View style={styles.section}>
        <Text style={styles.heading} accessibilityRole="header">
          Subscription
        </Text>
        <VisitAction
          title={expanded ? "Hide subscription details" : "View subscription details"}
          onPress={() => setExpanded(!expanded)}
        />
        {expanded && (
          <>
            {loading && (
              <Text accessibilityLiveRegion="polite" style={styles.value}>
                Loading subscription…
              </Text>
            )}
            {stale && (
              <Text style={styles.value}>Showing saved subscription details</Text>
            )}
            {billing && (
              <>
                <Fact
                  label="Plan"
                  value={`${billing.plan} · ${billing.status.replaceAll("_", " ")}`}
                />
                <Fact
                  label="Seats used"
                  value={`${billing.members} of ${billing.seats}`}
                />
                <Fact label="Active stores" value={String(billing.stores)} />
                <Fact label="Visits this month" value={String(billing.visits)} />
                {!!billing.access && <Text style={styles.value}>{billing.access}</Text>}
              </>
            )}
            {error && (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            )}
            <VisitAction
              title={error ? "Retry subscription" : "Refresh subscription"}
              disabled={loading}
              onPress={() => setRevision((value) => value + 1)}
            />
            <VisitAction
              title="Manage billing on the web"
              onPress={() => {
                void Linking.openURL(
                  new URL("/settings", session.baseUrl).toString()
                ).catch(() => setError("Could not open workspace billing."));
              }}
            />
          </>
        )}
      </View>
    </ScrollView>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  const { styles } = useStyles();
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text selectable style={styles.value}>
        {value}
      </Text>
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    page: { width: "100%", maxWidth: 680, alignSelf: "center", padding: 16, gap: 16 },
    section: { gap: 8 },
    heading: { color: theme.colors.textPrimary, fontSize: 18, fontWeight: "700" },
    row: {
      minHeight: 48,
      paddingVertical: 8,
      gap: 2,
      borderBottomColor: theme.colors.borderSubtle,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    label: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: "600" },
    value: { color: theme.colors.textSecondary, fontSize: 15 },
    error: { color: theme.colors.dangerText, fontSize: 14 },
  })
);
