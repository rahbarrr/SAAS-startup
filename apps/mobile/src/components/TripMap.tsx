import { memo } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import MapView, { Circle, Marker, Polyline } from "react-native-maps";
import { hasStoreCoordinates } from "../services/directions";
import { DEFAULT_GEOFENCE_RADIUS_METERS } from "../services/geofencing";
import { createThemedStyles } from "../theme";
import type { MobileTrip, MobileTripStop } from "../types";

export const TripMap = memo(function TripMap({
  stops,
  origin,
}: {
  stops: MobileTripStop[];
  origin: MobileTrip["origin"];
}) {
  const { styles, theme } = useStyles();
  const points = stops.filter(hasStoreCoordinates).map((stop) => ({
    stop,
    coordinate: { latitude: stop.latitude, longitude: stop.longitude },
  }));
  if (
    !points.length ||
    (Platform.OS === "android" && !process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY)
  )
    return null;

  const validOrigin = origin && hasStoreCoordinates(origin) ? origin : null;
  const coordinates = [
    ...(validOrigin ? [validOrigin] : []),
    ...points.map(({ coordinate }) => coordinate),
  ];
  const latitudes = coordinates.map(({ latitude }) => latitude);
  const longitudes = coordinates.map(({ longitude }) => longitude);
  const north = Math.max(...latitudes);
  const south = Math.min(...latitudes);
  const east = Math.max(...longitudes);
  const west = Math.min(...longitudes);
  const next = points.find(({ stop }) => stop.status === "planned");
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={styles.title}>
        Route preview
      </Text>
      <Text style={styles.caption}>
        Straight lines show stop order. Use Directions for a road route.
      </Text>
      <View style={styles.mapFrame}>
        <MapView
          style={styles.map}
          accessibilityLabel="Map of planned stores in visit order"
          userInterfaceStyle={theme.dark ? "dark" : "light"}
          initialRegion={{
            latitude: (north + south) / 2,
            longitude: (east + west) / 2,
            latitudeDelta: Math.max(0.015, (north - south) * 1.3),
            longitudeDelta: Math.max(0.015, (east - west) * 1.3),
          }}
        >
          {coordinates.length > 1 && (
            <Polyline
              coordinates={coordinates}
              strokeWidth={3}
              strokeColor={theme.colors.primary}
            />
          )}
          {validOrigin && <Marker coordinate={validOrigin} title="Trip origin" />}
          {next && (
            <Circle
              center={next.coordinate}
              radius={DEFAULT_GEOFENCE_RADIUS_METERS}
              strokeColor={theme.colors.primary}
              fillColor={`${theme.colors.primary}26`}
            />
          )}
          {points.map(({ stop, coordinate }) => (
            <Marker
              key={stop.id}
              coordinate={coordinate}
              title={`Stop ${stop.sequenceNumber} · ${stop.storeName}`}
              description={[stop.addressLine1, stop.city].filter(Boolean).join(", ")}
              tracksViewChanges={false}
            >
              <Text style={styles.pin}>{stop.sequenceNumber}</Text>
            </Marker>
          ))}
        </MapView>
      </View>
      {next && (
        <Text style={styles.caption}>
          Circle around {next.stop.storeName} shows the nearby-store reminder area.
          Check-in is verified by FieldTrack.
        </Text>
      )}
    </View>
  );
});

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    panel: { gap: theme.space.sm, paddingVertical: theme.space.md },
    title: {
      color: theme.colors.textPrimary,
      fontSize: theme.type.section,
      fontWeight: "600",
    },
    caption: { color: theme.colors.textSecondary, fontSize: theme.type.supporting },
    mapFrame: { borderRadius: theme.radii.card, overflow: "hidden" },
    map: { height: 260 },
    pin: {
      backgroundColor: theme.colors.primary,
      color: theme.colors.onPrimary,
      minWidth: 28,
      padding: 4,
      borderRadius: 12,
      overflow: "hidden",
      fontWeight: "600",
      textAlign: "center",
    },
  })
);
