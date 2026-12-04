import { createContext, useContext } from "react";
import { useColorScheme } from "react-native";

const light = {
  dark: false,
  colors: {
    canvasBg: "#FFFFFF",
    shellBg: "#FFFFFF",
    surfaceCard: "#FFFFFF",
    textPrimary: "#021D24",
    textSecondary: "#063442",
    textMuted: "#216A85",
    borderSubtle: "#C7E5F2",
    borderStrong: "#4F879B",
    primary: "#216A85",
    primarySoft: "#E5F2F7",
    onPrimary: "#FFFFFF",
    link: "#216A85",
    obsidianHero: "#042933",
    periwinkle: "#E5F2F7",
    emeraldLive: "#087A55",
    emeraldSoft: "#ECFDF5",
    emeraldText: "#087A55",
    warningAmber: "#B66A00",
    warningSoft: "#FFFBEB",
    warningText: "#8A5000",
    dangerSoft: "#FEF2F2",
    dangerText: "#C62828",
  },
  radii: { card: 12, hero: 12, pill: 8, input: 8 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  type: { supporting: 14, body: 16, card: 16, section: 18, screen: 27, metric: 28 },
  control: { target: 48, primary: 48 },
  motion: { progress: 300 },
};

const dark: typeof light = {
  ...light,
  dark: true,
  colors: {
    ...light.colors,
    canvasBg: "#021D24",
    shellBg: "#042933",
    surfaceCard: "#042933",
    textPrimary: "#C7E5F2",
    textSecondary: "#A9D2E1",
    textMuted: "#80B8CD",
    borderSubtle: "#216A85",
    borderStrong: "#65A7C2",
    primary: "#80B8CD",
    onPrimary: "#021D24",
    primarySoft: "#063442",
    link: "#80B8CD",
    obsidianHero: "#093F52",
    periwinkle: "#C7E5F2",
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

export type ThemePreference = "system" | "light" | "dark";
export const ThemeSettings = createContext<{
  preference: ThemePreference;
  select: (value: ThemePreference) => void;
}>({ preference: "system", select: () => {} });
export function createThemedStyles<T>(create: (theme: typeof light) => T) {
  const variants = {
    light: { theme: light, styles: create(light) },
    dark: { theme: dark, styles: create(dark) },
  };
  return function useStyles() {
    const system = useColorScheme();
    const { preference } = useContext(ThemeSettings);
    return (preference === "system" ? system : preference) === "dark"
      ? variants.dark
      : variants.light;
  };
}
