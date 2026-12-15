import { registerRootComponent } from "expo";
import { setNotificationHandler } from "expo-notifications";
import "./src/services/geofencing";
import { App } from "./src/App";

setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

// Register the root application component for native Android/iOS builds.
// Importing ./src/services/geofencing at the top level ensures TaskManager.defineTask
// is evaluated immediately on both foreground launch and headless background wakeups.
registerRootComponent(App);

