import { Pressable, StyleSheet, Text } from "react-native";
import { createThemedStyles } from "../theme";

export function VisitAction({
  title,
  onPress,
  disabled,
  primary,
  checked,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  checked?: boolean;
}) {
  const { styles } = useStyles();
  const filled = primary || checked;
  return (
    <Pressable
      accessibilityRole={checked === undefined ? "button" : "radio"}
      accessibilityState={{ disabled, checked }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        filled && styles.filled,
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
      minHeight: 48,
      paddingHorizontal: 16,
      paddingVertical: 8,
      justifyContent: "center",
      borderRadius: theme.radii.input,
      borderWidth: 1,
      borderColor: theme.colors.borderStrong,
    },
    filled: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    dimmed: { opacity: 0.65 },
    label: { color: theme.colors.textPrimary, fontWeight: "600", textAlign: "center" },
    filledLabel: { color: theme.colors.onPrimary },
  })
);
