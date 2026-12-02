import { useColorScheme } from "react-native";

const light = {
  dark: false,
  colors: {
    canvasBg: "#F7F8FA",
    shellBg: "#FFFFFF",
    surfaceCard: "#FFFFFF",
    textPrimary: "#111827",
    textSecondary: "#475569",
    textMuted: "#64748B",
    borderSubtle: "#E2E8F0",
    borderStrong: "#94A3B8",
    primary: "#4338CA",
    primarySoft: "#EEF2FF",
    onPrimary: "#FFFFFF",
    link: "#4338CA",
    obsidianHero: "#3730A3",
    periwinkle: "#E0E7FF",
    emeraldLive: "#047857",
    emeraldSoft: "#ECFDF5",
    emeraldText: "#047857",
    warningAmber: "#92400E",
    warningSoft: "#FFFBEB",
    warningText: "#92400E",
    dangerSoft: "#FEF2F2",
    dangerText: "#B91C1C",
  },
  radii: { card: 10, hero: 12, pill: 8, input: 8 },
};

const dark: typeof light = {
  ...light,
  dark: true,
  colors: {
    ...light.colors,
    canvasBg: "#10131B",
    shellBg: "#191E29",
    surfaceCard: "#191E29",
    textPrimary: "#F1F5F9",
    textSecondary: "#CBD5E1",
    textMuted: "#A1AEC1",
    borderSubtle: "#343D4F",
    borderStrong: "#64748B",
    primary: "#A5B4FC",
    onPrimary: "#1E1B4B",
    primarySoft: "#30345B",
    link: "#A5B4FC",
    emeraldLive: "#047857",
    emeraldSoft: "#12362D",
    emeraldText: "#6EE7B7",
    warningSoft: "#342A16",
    warningText: "#FCD34D",
    warningAmber: "#FCD34D",
    dangerSoft: "#3C2027",
    dangerText: "#FCA5A5",
  },
};

export function createThemedStyles<T>(create: (theme: typeof light) => T) {
  const variants = {
    light: { theme: light, styles: create(light) },
    dark: { theme: dark, styles: create(dark) },
  };
  return function useStyles() {
    return useColorScheme() === "dark" ? variants.dark : variants.light;
  };
}
