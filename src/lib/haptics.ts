import HapticFeedback from 'react-native-haptic-feedback';

const opts = {
  enableVibrateFallback: false,
  ignoreAndroidSystemSettings: false,
};

/** Light impact on handle grab. */
export const hapticGrab = () => HapticFeedback.trigger('impactLight', opts);
/** Selection tick on detents and snaps. */
export const hapticTick = () => HapticFeedback.trigger('selection', opts);
/** Export finished. */
export const hapticSuccess = () =>
  HapticFeedback.trigger('notificationSuccess', opts);
export const hapticError = () =>
  HapticFeedback.trigger('notificationError', opts);
