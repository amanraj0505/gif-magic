import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import Animated, {
  FadeInDown,
  FadeOutDown,
  ReduceMotion,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, font, radius } from '../theme';

type Tone = 'default' | 'error';
interface ToastApi {
  show: (message: string, tone?: Tone) => void;
}

const ToastContext = createContext<ToastApi>({ show: () => {} });

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

/** Small in-house toast: one message at a time, auto-dismiss, announced to screen readers. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<{
    id: number;
    message: string;
    tone: Tone;
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const insets = useSafeAreaInsets();

  const show = useCallback((message: string, tone: Tone = 'default') => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: Date.now(), message, tone });
    AccessibilityInfo.announceForAccessibility(message);
    timer.current = setTimeout(() => setToast(null), 2400);
  }, []);
  const api = useMemo(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <View
        pointerEvents="none"
        style={[styles.host, { bottom: insets.bottom + 168 }]}
      >
        {toast ? (
          <Animated.View
            key={toast.id}
            entering={FadeInDown.springify()
              .damping(18)
              .stiffness(180)
              .reduceMotion(ReduceMotion.System)}
            exiting={FadeOutDown.duration(160).reduceMotion(
              ReduceMotion.System,
            )}
            style={[styles.toast, toast.tone === 'error' && styles.error]}
          >
            <Text style={styles.text}>{toast.message}</Text>
          </Animated.View>
        ) : null}
      </View>
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: {
    backgroundColor: color.surfaceRaised,
    borderRadius: radius.pill,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.stroke,
  },
  error: { borderColor: color.danger },
  text: {
    fontFamily: font.medium,
    fontSize: 14,
    lineHeight: 20,
    color: color.text,
  },
});
