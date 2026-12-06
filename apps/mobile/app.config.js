const fs = require("node:fs/promises");
const path = require("node:path");
const { withDangerousMod } = require("expo/config-plugins");

function withWorkManagerConstructor(config) {
  return withDangerousMod(config, [
    "android",
    async (config) => {
      const file = path.join(
        config.modRequest.platformProjectRoot,
        "app/proguard-rules.pro"
      );
      const rule =
        "-keepclassmembers class androidx.work.impl.WorkDatabase_Impl { public <init>(); }";
      const contents = await fs.readFile(file, "utf8");
      if (!contents.includes(rule)) {
        // Room creates the WorkManager database through this constructor at startup.
        await fs.appendFile(file, `\n${rule}\n`);
      }
      return config;
    },
  ]);
}

module.exports = ({ config }) => {
  const staging = process.env.FIELDTRACK_APP_VARIANT === "staging";
  return withWorkManagerConstructor({
    ...config,
    ...(staging && { name: "FieldTrack Staging", scheme: "fieldtrack-staging" }),
    android: {
      ...config.android,
      blockedPermissions: [
        ...(config.android?.blockedPermissions ?? []),
        "android.permission.READ_MEDIA_IMAGES",
      ],
      ...(staging && { package: "com.fieldtrack.mobile.staging" }),
      ...(process.env.GOOGLE_SERVICES_JSON && {
        googleServicesFile: process.env.GOOGLE_SERVICES_JSON,
      }),
    },
    plugins: [
      ...config.plugins,
      [
        "react-native-maps",
        { androidGoogleMapsApiKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY },
      ],
      [
        "expo-image-picker",
        {
          photosPermission: "Choose a photo to attach to a store visit.",
          cameraPermission: "Take a photo to attach to a store visit.",
          microphonePermission: false,
        },
      ],
      [
        "expo-local-authentication",
        { faceIDPermission: "Unlock your saved FieldTrack workspace." },
      ],
      "expo-notifications",
      "expo-web-browser",
    ],
  });
};
