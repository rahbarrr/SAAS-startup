import { Pressable, StyleSheet, Text, View } from "react-native";
import { NativeIcon, type NativeIconName } from "./NativeIcon";
import { createThemedStyles } from "../theme";

export function WorkspaceHeader({
  title,
  context,
  onBack,
  action,
}: {
  title: string;
  context?: string;
  onBack?: () => void;
  action?: { icon: NativeIconName; label: string; onPress: () => void };
}) {
  const { styles, theme } = useStyles();
  return (
    <View style={styles.header}>
      {onBack && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to trips"
          onPress={onBack}
          style={styles.action}
        >
          <NativeIcon name="back" color={theme.colors.textPrimary} />
        </Pressable>
      )}
      <View style={styles.titles}>
        {context && <Text style={styles.context}>{context}</Text>}
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
      </View>
      {action && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.label}
          onPress={action.onPress}
          style={styles.action}
        >
          <NativeIcon name={action.icon} color={theme.colors.textPrimary} />
        </Pressable>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 64,
      paddingVertical: 8,
    },
    titles: { flex: 1, minWidth: 0, gap: 2 },
    context: { color: theme.colors.textSecondary, fontSize: 13, fontWeight: "500" },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 25,
      fontWeight: "700",
      letterSpacing: -0.6,
    },
    action: {
      minWidth: 48,
      minHeight: 48,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: theme.radii.card,
    },
  })
);
