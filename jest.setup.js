/* global jest */
// The Turbo Module only exists in the native binary; give JS tests an inert stand-in.
jest.mock('./specs/NativeGifMaker', () => {
  const sub = { remove: () => {} };
  return {
    __esModule: true,
    default: new Proxy(
      {
        getDocumentsDir: () => '/tmp',
        cancel: () => {},
        setKeepScreenOn: () => {},
        isBenchmarkBuild: () => false,
        onProgress: () => sub,
      },
      {
        get: (target, prop) => (prop in target ? target[prop] : () => Promise.resolve(null)),
      },
    ),
  };
});
jest.mock('react-native-worklets', () => require('react-native-worklets/lib/module/mock'));
jest.mock('@gorhom/bottom-sheet', () => require('@gorhom/bottom-sheet/mock'));
jest.mock('react-native-haptic-feedback', () => ({ __esModule: true, default: { trigger: () => {} } }));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native-mmkv', () => {
  const store = new Map();
  return {
    createMMKV: () => ({
      set: (k, v) => store.set(k, v),
      getString: k => store.get(k),
      remove: k => store.delete(k),
      getAllKeys: () => Array.from(store.keys()),
    }),
  };
});
jest.mock('react-native-video', () => 'Video');
