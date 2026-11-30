import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { color, font } from '../theme';

/** 56dp bar: left slot, centered title, right slot. */
export const TopBar = memo(function TopBarImpl({
  left,
  title,
  right,
}: {
  left?: React.ReactNode;
  title?: string;
  right?: React.ReactNode;
}) {
  return (
    <View style={styles.bar}>
      <View style={styles.side}>{left}</View>
      {title ? (
        <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
          {title}
        </Text>
      ) : (
        <View style={styles.flex} />
      )}
      <View style={[styles.side, styles.right]}>{right}</View>
    </View>
  );
});

const styles = StyleSheet.create({
  bar: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  side: { minWidth: 96, flexDirection: 'row', alignItems: 'center', gap: 8 },
  right: { justifyContent: 'flex-end' },
  flex: { flex: 1 },
  title: {
    flex: 1,
    textAlign: 'center',
    fontFamily: font.semibold,
    fontSize: 16,
    color: color.text,
  },
});
