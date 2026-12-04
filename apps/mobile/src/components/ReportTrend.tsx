import { memo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { createThemedStyles } from "../theme";

const height = 44;

export const ReportTrend = memo(function ReportTrend({ values }: { values: number[] }) {
  const { styles } = useStyles();
  const [width, setWidth] = useState(0);
  if (values.length < 2) return null;
  const step = (width - 8) / (values.length - 1);
  const points = values.map((value, index) => ({
    x: 4 + index * step,
    y: 4 + (height - 8) * (1 - value),
  }));

  return (
    <View
      style={styles.plot}
      importantForAccessibility="no-hide-descendants"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {width > 8 &&
        points.map(({ x, y }, index) => {
          const previous = points[index - 1];
          if (!previous) return null;
          const deltaX = x - previous.x;
          const deltaY = y - previous.y;
          const length = Math.hypot(deltaX, deltaY);
          return (
            <View
              key={index}
              style={[
                styles.segment,
                {
                  width: length,
                  left: (x + previous.x - length) / 2,
                  top: (y + previous.y) / 2 - 1,
                  transform: [{ rotate: `${Math.atan2(deltaY, deltaX)}rad` }],
                },
              ]}
            />
          );
        })}
    </View>
  );
});

const useStyles = createThemedStyles((theme) =>
  StyleSheet.create({
    plot: {
      height,
      backgroundColor: theme.colors.canvasBg,
      borderRadius: theme.radii.input,
    },
    segment: {
      position: "absolute",
      height: 2,
      borderRadius: 1,
      backgroundColor: theme.colors.primary,
    },
  })
);
