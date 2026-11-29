module.exports = ({ config }) => ({
  ...config,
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
