import { useEffect, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { formatVisitDuration } from "../services/visitDuration";
import { createThemedStyles } from "../theme";

export function VisitDuration({ checkedInAt }: { checkedInAt: string }) {
  const { styles } = useStyles();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const interval = setInterval(refresh, 1000);
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      clearInterval(interval);
      listener.remove();
    };
  }, []);

  const duration = formatVisitDuration(checkedInAt, now);
  return (
    <View style={styles.panel}>
      <Text style={styles.label}>Visit duration</Text>
      <Text style={styles.duration} selectable>
        {duration ?? "Unavailable"}
      </Text>
      <Text style={styles.label}>
        {duration ? "From accepted check-in" : "Check your device clock"}
      </Text>
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    panel: { paddingVertical: 16, gap: 8, alignItems: "center" },
    label: { fontSize: 14, color: theme.colors.textSecondary },
    duration: {
      fontSize: theme.type.metric,
      fontWeight: "600",
      color: theme.colors.textPrimary,
      fontVariant: ["tabular-nums"],
    },
  })
);
