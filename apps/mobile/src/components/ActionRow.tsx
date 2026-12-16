import { Pressable, StyleSheet, Text, View } from "react-native";
import { NativeIcon, type NativeIconName } from "./NativeIcon";
import { createThemedStyles } from "../theme";

export function ActionRow({
  icon,
  title,
  detail,
  label,
  selected,
  disabled,
  onPress,
}: {
  icon: NativeIconName;
  title: string;
  detail?: string;
  label?: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { styles, theme } = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityHint={detail}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: theme.colors.primarySoft }}
      style={[styles.row, disabled && styles.disabled]}
    >
      <View style={styles.marker}>
        <NativeIcon name={icon} size={18} color={theme.colors.link} />
      </View>
      <View style={styles.content}>
        <Text style={styles.title}>{title}</Text>
        {detail && <Text style={styles.detail}>{detail}</Text>}
      </View>
      <NativeIcon
        name={selected ? "check" : "next"}
        size={18}
        color={theme.colors.link}
      />
    </Pressable>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    row: {
      minHeight: 54,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSubtle,
      paddingVertical: 6,
    },
    disabled: { opacity: 0.65 },
    marker: {
      width: 34,
      height: 34,
      borderRadius: 8,
      backgroundColor: theme.colors.primarySoft,
      justifyContent: "center",
      alignItems: "center",
    },
    content: { flex: 1, gap: 4 },
    title: { color: theme.colors.textPrimary, fontWeight: "600", fontSize: 15 },
    detail: { color: theme.colors.textSecondary, fontSize: theme.type.supporting },
  })
);
