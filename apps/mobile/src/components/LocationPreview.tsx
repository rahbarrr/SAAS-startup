import { memo, useState } from "react";
import {
  Alert,
  Image,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import MapView, { Circle, Marker } from "react-native-maps";
import { mapViewport, tileSize, type MapPoint } from "../services/mapViewport";
import { createThemedStyles } from "../theme";

export const needsStreetTiles =
  Platform.OS === "android" && !process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_KEY;
const height = 144;
const headers = { "User-Agent": "FieldTrack-Android/1.0 (com.fieldtrack.mobile)" };

export function LocationPreview({
  center,
  label,
  radiusMeters,
}: {
  center: MapPoint;
  label: string;
  radiusMeters?: number;
}) {
  const { styles, theme } = useStyles();
  const position = { latitude: center.latitude, longitude: center.longitude };
  if (needsStreetTiles) {
    return (
      <StreetPreview points={[position]} label={label} radiusMeters={radiusMeters} />
    );
  }
  const delta = Math.max(0.006, ((radiusMeters ?? 0) * 3) / 111_000);
  return (
    <View style={styles.frame}>
      <MapView
        key={`${position.latitude}:${position.longitude}:${delta}`}
        style={StyleSheet.absoluteFill}
        accessibilityLabel={label}
        initialRegion={{ ...position, latitudeDelta: delta, longitudeDelta: delta }}
        scrollEnabled={false}
        zoomEnabled={false}
        pitchEnabled={false}
        rotateEnabled={false}
        userInterfaceStyle={theme.dark ? "dark" : "light"}
      >
        {radiusMeters != null && (
          <Circle
            center={position}
            radius={radiusMeters}
            strokeColor={theme.colors.primary}
            fillColor={theme.colors.primary + "25"}
          />
        )}
        <Marker coordinate={position} title={label} />
      </MapView>
    </View>
  );
}

// Android without a Maps SDK key. Only currently displayed street tiles are requested.
// Pins, route order and check-in boundaries are local overlays.
export const StreetPreview = memo(function StreetPreview({
  points,
  label,
  radiusMeters,
}: {
  points: readonly (MapPoint & { number?: number })[];
  label: string;
  radiusMeters?: number;
}) {
  const { styles, theme } = useStyles();
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState<string>();
  const map = mapViewport(points, width, height, radiusMeters);
  const unavailable =
    map && (!map.tiles.length || map.tiles.some((tile) => tile.uri === failed));
  return (
    <View style={styles.frame} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        style={StyleSheet.absoluteFill}
      >
        {!unavailable &&
          map?.tiles.map(({ uri, top, left }) => (
            <Image
              key={`${left}:${top}`}
              accessible={false}
              source={{ uri, headers, cache: "force-cache" }}
              fadeDuration={0}
              onError={() => setFailed(uri)}
              style={[styles.tile, { top, left }]}
            />
          ))}
        {map && map.radius > 0 && (
          <View
            style={[
              styles.area,
              {
                width: map.radius * 2,
                height: map.radius * 2,
                borderRadius: map.radius,
                top: height / 2 - map.radius,
                left: width / 2 - map.radius,
              },
            ]}
          />
        )}
        {map?.pins.map((pin, index) => {
          const previous = map.pins[index - 1];
          if (!previous) return null;
          const dx = pin.x - previous.x,
            dy = pin.y - previous.y;
          const length = Math.hypot(dx, dy);
          return (
            <View
              key={index}
              style={[
                styles.line,
                {
                  left: (pin.x + previous.x - length) / 2,
                  top: (pin.y + previous.y) / 2 - 1.5,
                  width: length,
                  transform: [{ rotate: Math.atan2(dy, dx) + "rad" }],
                },
              ]}
            />
          );
        })}
        {map?.pins.map(({ x, y }, index) => {
          const number = points[index]?.number;
          return number == null ? (
            <View key={index} style={[styles.dot, { top: y - 9, left: x - 9 }]} />
          ) : (
            <Text
              key={index}
              maxFontSizeMultiplier={1.15}
              style={[styles.pin, { top: y - 14, left: x - 14 }]}
            >
              {number}
            </Text>
          );
        })}
      </View>
      {unavailable ? (
        <Pressable
          accessibilityRole="button"
          style={styles.attribution}
          disabled={!map.tiles.length}
          onPress={() => setFailed(undefined)}
        >
          <Text style={styles.note}>
            {map.tiles.length
              ? "Street map unavailable · Retry"
              : "Street map unavailable"}
          </Text>
        </Pressable>
      ) : map ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="OpenStreetMap copyright and contributors"
          style={styles.attribution}
          android_ripple={{ color: theme.colors.primarySoft }}
          onPress={() =>
            void Linking.openURL("https://www.openstreetmap.org/copyright").catch(() =>
              Alert.alert("Could not open map credits")
            )
          }
        >
          <Text style={styles.note}>© OpenStreetMap contributors</Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    frame: {
      height,
      overflow: "hidden",
      backgroundColor: theme.colors.primarySoft,
      borderRadius: theme.radii.input,
    },
    tile: {
      position: "absolute",
      width: tileSize,
      height: tileSize,
      opacity: theme.dark ? 0.63 : 0.9,
    },
    area: {
      position: "absolute",
      backgroundColor: theme.colors.primary + "30",
      borderWidth: 1.5,
      borderColor: theme.colors.primary,
    },
    line: { position: "absolute", backgroundColor: theme.colors.primary, height: 3 },
    dot: {
      position: "absolute",
      width: 18,
      height: 18,
      borderRadius: 9,
      borderWidth: 3,
      borderColor: theme.colors.onPrimary,
      backgroundColor: theme.colors.primary,
    },
    pin: {
      position: "absolute",
      color: theme.colors.onPrimary,
      backgroundColor: theme.colors.primary,
      textAlign: "center",
      width: 28,
      height: 28,
      borderRadius: 14,
      lineHeight: 24,
      fontWeight: "700",
      fontSize: 13,
      borderWidth: 1.5,
      borderColor: theme.colors.onPrimary,
    },
    attribution: {
      position: "absolute",
      right: 0,
      bottom: 0,
      minHeight: 48,
      justifyContent: "flex-end",
    },
    note: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      paddingHorizontal: 5,
      paddingVertical: 2,
      backgroundColor: theme.colors.surfaceCard,
      borderTopLeftRadius: 4,
    },
  })
);
