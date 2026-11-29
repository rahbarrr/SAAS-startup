import { Pressable, StyleSheet, Text } from "react-native";
import { MOBILE_THEME as theme } from "../theme";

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

const styles = StyleSheet.create({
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
    backgroundColor: theme.colors.forest800,
    borderColor: theme.colors.forest800,
  },
  dimmed: { opacity: 0.65 },
  label: { color: theme.colors.forest950, fontWeight: "700", textAlign: "center" },
  filledLabel: { color: theme.colors.ivory },
});
