import { Image } from "react-native";
import menu from "../../assets/icons/menu.png";
import home from "../../assets/icons/home.png";
import overview from "../../assets/icons/overview.png";
import calendar from "../../assets/icons/calendar.png";
import reports from "../../assets/icons/reports.png";
import team from "../../assets/icons/team.png";
import approvals from "../../assets/icons/approvals.png";
import trips from "../../assets/icons/trips.png";
import visits from "../../assets/icons/visits.png";
import history from "../../assets/icons/history.png";
import profile from "../../assets/icons/profile.png";
import back from "../../assets/icons/back.png";
import next from "../../assets/icons/next.png";
import check from "../../assets/icons/check.png";
import shield from "../../assets/icons/shield.png";
import bell from "../../assets/icons/bell.png";
import store from "../../assets/icons/store.png";
import workspace from "../../assets/icons/workspace.png";
import sync from "../../assets/icons/sync.png";
import signOut from "../../assets/icons/sign-out.png";
import settings from "../../assets/icons/settings.png";

// Lucide line artwork rendered at 3× so it can use native tinting on both platforms.
const artwork = {
  menu,
  home,
  overview,
  calendar,
  reports,
  team,
  approvals,
  trips,
  visits,
  history,
  profile,
  back,
  next,
  check,
  shield,
  bell,
  store,
  workspace,
  sync,
  signOut,
  settings,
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
