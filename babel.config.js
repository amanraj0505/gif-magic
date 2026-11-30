module.exports = api => {
  const isProd = api.env('production');
  return {
    presets: ['module:@react-native/babel-preset'],
    plugins: [
      // No logging in release builds (§6.4).
      // GIFMAGIC_PERF_LOGS=1 keeps console.info ("[perf] …" timings) in benchmark builds.
      ...(isProd
        ? [['transform-remove-console', { exclude: process.env.GIFMAGIC_PERF_LOGS ? ['error', 'info'] : ['error'] }]]
        : []),
      // Must be last.
      'react-native-worklets/plugin',
    ],
  };
};
