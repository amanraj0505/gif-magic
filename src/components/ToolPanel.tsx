import React, { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { color, radius, spring } from '../theme';

/** Compact bottom panel (surface, top radius xl, grab handle) that springs in above the dock. */
export const ToolPanel = memo(function ToolPanelImpl({
  children,
}: {
  children: React.ReactNode;
}) {
  const t = useSharedValue(0);
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    t.value = reduceMotion
      ? 1
      : withSpring(1, { ...spring, overshootClamping: true });
  }, [t, reduceMotion]);
  const style = useAnimatedStyle(() => ({
    opacity: t.value,
    transform: [{ translateY: (1 - t.value) * 24 }],
  }));
  return (
    <Animated.View style={[styles.panel, style]}>
      <View style={styles.grab} />
      {children}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  panel: {
    backgroundColor: color.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderBottomLeftRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
    paddingHorizontal: 16,
    paddingBottom: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: color.stroke,
  },
  grab: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: color.textFaint,
    marginTop: 8,
  },
});
