import { memo, useEffect, useMemo, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import { createThemedStyles } from "../theme";
import { useReducedMotion } from "./useReducedMotion";

const size = 56;
const radius = size / 2;

export const RouteProgress = memo(function RouteProgress({
  visited,
  total,
}: {
  visited: number;
  total: number;
}) {
  const { styles, theme } = useStyles();
  const reduced = useReducedMotion();
  const fraction = visited / total;
  const [progress] = useState(() => new Animated.Value(fraction));
  const rotation = useMemo(
    () => ({
      right: progress.interpolate({
        inputRange: [0, 0.5, 1],
        outputRange: ["0deg", "180deg", "180deg"],
      }),
      left: progress.interpolate({
        inputRange: [0, 0.5, 1],
        outputRange: ["0deg", "0deg", "180deg"],
      }),
    }),
    [progress]
  );

  useEffect(() => {
    if (reduced) {
      progress.setValue(fraction);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: fraction,
      duration: theme.motion.progress,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [fraction, progress, reduced, theme.motion.progress]);

  return (
    <View style={styles.track} importantForAccessibility="no-hide-descendants">
      <RingSegment color={theme.colors.primary} {...rotation} />
      <View style={styles.center} />
    </View>
  );
});

export const StatusDonut = memo(function StatusDonut({
  segments,
}: {
  segments: { label: string; count: number; color: string }[];
}) {
  const { styles } = useStyles();
  const total = segments.reduce((sum, segment) => sum + segment.count, 0);
  let offset = 0;
  return (
    <View style={styles.track} importantForAccessibility="no-hide-descendants">
      {segments.map(({ label, count, color }) => {
        const start = offset;
        const angle = (360 * count) / total;
        offset += angle;
        return (
          <RingSegment
            key={label}
            color={color}
            start={start}
            right={`${Math.min(angle, 180)}deg`}
            left={`${Math.max(0, angle - 180)}deg`}
          />
        );
      })}
      <View style={styles.center} />
    </View>
  );
});

type Rotation = string | Animated.AnimatedInterpolation<string>;

function RingSegment({
  color,
  right,
  left,
  start = 0,
}: {
  color: string;
  right: Rotation;
  left: Rotation;
  start?: number;
}) {
  const { styles } = useStyles();
  return (
    <View style={[styles.segment, { transform: [{ rotate: `${start}deg` }] }]}>
      <View style={[styles.clip, { left: radius }]}>
        <Animated.View
          style={[styles.disc, { left: -radius, transform: [{ rotate: right }] }]}
        >
          <View style={[styles.half, { backgroundColor: color }]} />
        </Animated.View>
      </View>
      <View style={styles.clip}>
        <Animated.View style={[styles.disc, { transform: [{ rotate: left }] }]}>
          <View style={[styles.half, { left: radius, backgroundColor: color }]} />
        </Animated.View>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    track: {
      width: size,
      height: size,
      borderRadius: radius,
      backgroundColor: theme.colors.borderSubtle,
    },
    segment: StyleSheet.absoluteFill,
    clip: { position: "absolute", width: radius, height: size, overflow: "hidden" },
    disc: {
      position: "absolute",
      width: size,
      height: size,
      borderRadius: radius,
      overflow: "hidden",
    },
    half: {
      position: "absolute",
      width: radius,
      height: size,
    },
    center: {
      position: "absolute",
      inset: 6,
      borderRadius: radius,
      backgroundColor: theme.colors.surfaceCard,
    },
  })
);
