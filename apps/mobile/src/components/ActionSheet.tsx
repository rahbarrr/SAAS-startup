import type { ReactNode } from "react";
import { Modal, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { createThemedStyles } from "../theme";
import { useReducedMotion } from "./useReducedMotion";

export function ActionSheet({
  visible,
  onClose,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { styles } = useStyles();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  return (
    <Modal
      visible={visible}
      transparent
      animationType={reduced ? "none" : "slide"}
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.overlay,
          {
            paddingTop: insets.top + 16,
            paddingBottom: insets.bottom,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          accessibilityViewIsModal
          style={styles.sheet}
          contentContainerStyle={styles.content}
        >
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: "flex-end",
      alignItems: "center",
      backgroundColor: "#10182880",
    },
    sheet: {
      width: "100%",
      maxWidth: 580,
      flexGrow: 0,
      flexShrink: 1,
      backgroundColor: theme.colors.surfaceCard,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
    },
    content: { padding: theme.space.lg, paddingBottom: theme.space.xl },
  })
);
