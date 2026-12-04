import { useColorScheme } from "react-native";

const light = {
  dark: false,
  colors: {
    canvasBg: "#F5F7FB",
    shellBg: "#FFFFFF",
    surfaceCard: "#FFFFFF",
    textPrimary: "#101828",
    textSecondary: "#475569",
    textMuted: "#667085",
    borderSubtle: "#D7DEEA",
    borderStrong: "#77859B",
    primary: "#2156D9",
    primarySoft: "#E9EFFF",
    onPrimary: "#FFFFFF",
    link: "#2156D9",
    obsidianHero: "#173B8F",
    periwinkle: "#E9EFFF",
    emeraldLive: "#087A55",
    emeraldSoft: "#ECFDF5",
    emeraldText: "#087A55",
    warningAmber: "#B66A00",
    warningSoft: "#FFFBEB",
    warningText: "#8A5000",
    dangerSoft: "#FEF2F2",
    dangerText: "#C62828",
  },
  radii: { card: 16, hero: 16, pill: 12, input: 12 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  type: { supporting: 14, body: 16, card: 16, section: 18, screen: 24, metric: 30 },
  control: { target: 48, primary: 52 },
  motion: { progress: 300 },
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
    borderStrong: "#8190A7",
    primary: "#A9C3FF",
    onPrimary: "#102556",
    primarySoft: "#253755",
    link: "#A9C3FF",
    obsidianHero: "#1C3153",
    periwinkle: "#C3D6FF",
    emeraldLive: "#087A55",
    emeraldSoft: "#12362D",
    emeraldText: "#6EE7B7",
    warningSoft: "#342A16",
    warningText: "#FCD34D",
    warningAmber: "#FCD34D",
    dangerSoft: "#3C2027",
    dangerText: "#FCA5A5",
  },
};

export const mobileThemes = { light, dark };

export function createThemedStyles<T>(create: (theme: typeof light) => T) {
  const variants = {
    light: { theme: light, styles: create(light) },
    dark: { theme: dark, styles: create(dark) },
  };
  return function useStyles() {
    return useColorScheme() === "dark" ? variants.dark : variants.light;
  };
}
