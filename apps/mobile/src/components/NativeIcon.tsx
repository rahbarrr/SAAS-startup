import { Image } from "react-native";

// Lucide line artwork rendered at 3× so it can use native tinting on both platforms.
const artwork = {
  menu: require("../../assets/icons/menu.png"),
  home: require("../../assets/icons/home.png"),
  overview: require("../../assets/icons/overview.png"),
  calendar: require("../../assets/icons/calendar.png"),
  reports: require("../../assets/icons/reports.png"),
  team: require("../../assets/icons/team.png"),
  approvals: require("../../assets/icons/approvals.png"),
  trips: require("../../assets/icons/trips.png"),
  visits: require("../../assets/icons/visits.png"),
  history: require("../../assets/icons/history.png"),
  profile: require("../../assets/icons/profile.png"),
  back: require("../../assets/icons/back.png"),
  next: require("../../assets/icons/next.png"),
  check: require("../../assets/icons/check.png"),
  shield: require("../../assets/icons/shield.png"),
  bell: require("../../assets/icons/bell.png"),
  store: require("../../assets/icons/store.png"),
  workspace: require("../../assets/icons/workspace.png"),
  sync: require("../../assets/icons/sync.png"),
  signOut: require("../../assets/icons/sign-out.png"),
  settings: require("../../assets/icons/settings.png"),
} as const;

export type NativeIconName = keyof typeof artwork;

export function NativeIcon({
  name,
  color,
  size = 22,
}: {
  name: NativeIconName;
  color: string;
  size?: number;
}) {
  return (
    <Image
      source={artwork[name]}
      accessible={false}
      style={{ width: size, height: size, tintColor: color }}
    />
  );
}
