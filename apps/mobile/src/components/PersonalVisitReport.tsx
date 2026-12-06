import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { FieldTrackMobileApiClient, MobileRequestError } from "../services/api";
import {
  readWorkspaceSnapshot,
  saveWorkspaceSnapshot,
  type DirectoryScope,
} from "../services/storeDirectoryCache";
import { createThemedStyles } from "../theme";
import { DailyVisitChart } from "./DailyVisitChart";
import { VisitAction } from "./VisitAction";

const resource = "personal-visit-report";
type Report = Awaited<ReturnType<FieldTrackMobileApiClient["getPersonalVisitReport"]>>;

export function PersonalVisitReport({
  cacheScope,
  client,
  revision,
}: {
  cacheScope: DirectoryScope | null;
  client: FieldTrackMobileApiClient;
  revision: number;
}) {
  const { styles } = useStyles();
  const [report, setReport] = useState<Report>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [stale, setStale] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    async function load() {
      const saved =
        cacheScope &&
        (await readWorkspaceSnapshot<Report>(cacheScope, resource).catch(() => null));
      if (!active) return;
      if (saved) {
        setReport(saved);
        setStale(true);
      }
      try {
        const fresh = await client.getPersonalVisitReport();
        if (!active) return;
        setReport(fresh);
        setStale(false);
        if (cacheScope)
          void saveWorkspaceSnapshot(cacheScope, resource, fresh).catch(() => {});
      } catch (cause) {
        if (!active) return;
        if (
          cause instanceof MobileRequestError &&
          [401, 403, 404].includes(cause.status)
        ) {
          setReport(undefined);
          setStale(false);
          if (cacheScope)
            void saveWorkspaceSnapshot(cacheScope, resource, null).catch(() => {});
        }
        setError(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [cacheScope, client, retry, revision]);

  const total = report?.days.reduce((sum, day) => sum + day.count, 0);
  return (
    <View style={styles.section}>
      {report ? (
        <>
          <Text style={styles.heading} accessibilityRole="header">
            {total} completed {total === 1 ? "visit" : "visits"}
          </Text>
          <Text style={styles.support}>Last 7 days · UTC</Text>
          {stale && <Text style={styles.support}>Showing last saved visit totals</Text>}
          <DailyVisitChart days={report.days} />
        </>
      ) : (
        loading && (
          <View
            accessible
            accessibilityLabel="Loading personal visit report"
            accessibilityState={{ busy: true }}
          >
            <View style={styles.skeleton} />
          </View>
        )
      )}
      {error && (
        <>
          <Text style={styles.support} accessibilityRole="alert">
            Could not refresh your visit totals.
          </Text>
          <VisitAction
            title="Retry report"
            onPress={() => setRetry((value) => value + 1)}
          />
        </>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    section: { gap: 8 },
    heading: { color: theme.colors.textPrimary, fontSize: 22, fontWeight: "700" },
    support: { color: theme.colors.textSecondary, fontSize: 14 },
    skeleton: {
      height: 140,
      borderRadius: theme.radii.input,
      backgroundColor: theme.colors.primarySoft,
    },
  })
);
