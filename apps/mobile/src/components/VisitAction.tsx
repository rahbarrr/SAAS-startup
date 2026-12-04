import { Pressable, StyleSheet, Text } from "react-native";
import { createThemedStyles } from "../theme";

export function VisitAction({
  title,
  onPress,
  disabled,
  primary,
  checked,
  full,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  checked?: boolean;
  full?: boolean;
}) {
  const { styles, theme } = useStyles();
  const filled = primary || checked;
  return (
    <Pressable
      accessibilityRole={checked === undefined ? "button" : "radio"}
      accessibilityState={{ disabled, checked }}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: filled ? "#FFFFFF26" : theme.colors.primarySoft }}
      style={({ pressed }) => [
        styles.button,
        filled && styles.filled,
        primary && styles.primary,
        full && styles.full,
        (pressed || disabled) && styles.dimmed,
      ]}
    >
      <Text style={[styles.label, filled && styles.filledLabel]}>{title}</Text>
    </Pressable>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    button: {
      minHeight: theme.control.target,
      overflow: "hidden",
      paddingHorizontal: 16,
      paddingVertical: 8,
      justifyContent: "center",
      borderRadius: theme.radii.input,
      borderWidth: 1,
      borderColor: theme.colors.borderStrong,
    },
    full: { alignSelf: "stretch" },
    primary: { minHeight: theme.control.primary },
    filled: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    dimmed: { opacity: 0.65 },
    label: {
      color: theme.colors.textPrimary,
      fontSize: theme.type.supporting,
      fontWeight: "600",
      textAlign: "center",
    },
    filledLabel: { color: theme.colors.onPrimary },
  })
);
