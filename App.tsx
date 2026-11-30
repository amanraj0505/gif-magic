import React, { useEffect } from 'react';
import { StatusBar, StyleSheet } from 'react-native';
import {
  DarkTheme,
  NavigationContainer,
  type Theme,
} from '@react-navigation/native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  SafeAreaProvider,
  initialWindowMetrics,
} from 'react-native-safe-area-context';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { ToastProvider } from './src/components/Toast';
import { useDraftAutosave } from './src/features/drafts/useDraftAutosave';
import { RootNavigator } from './src/navigation/RootNavigator';
import { GifMaker } from './src/native/gifMaker';
import { color } from './src/theme';

const theme: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: color.bg,
    card: color.bg,
    text: color.text,
    primary: color.accent,
    border: color.stroke,
  },
};

export default function App() {
  // Drafts autosave 1 s after any edit and when the app goes to the background.
  useDraftAutosave();
  useEffect(() => {
    // Remove temp files older than 24 h, off the startup path.
    const t = setTimeout(() => GifMaker.clearTempCache().catch(() => {}), 2000);
    return () => clearTimeout(t);
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      {/* Known insets on the first frame: no blank render while waiting for native layout. */}
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <BottomSheetModalProvider>
          <ToastProvider>
            <StatusBar barStyle="light-content" />
            <NavigationContainer theme={theme}>
              <RootNavigator />
            </NavigationContainer>
          </ToastProvider>
        </BottomSheetModalProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bg },
});
