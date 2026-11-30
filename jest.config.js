module.exports = {
  preset: '@react-native/jest-preset',
  setupFiles: ['./node_modules/react-native-gesture-handler/jestSetup.js', './jest.setup.js'],
  setupFilesAfterEnv: ['./jest.after.js'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'mjs', 'json'],
  transform: { '^.+\\.(js|jsx|ts|tsx|mjs)$': 'babel-jest' },
  // Reanimated 4.8's native initializer calls a CSS API its JS test backend doesn't implement;
  // in tests use its JS initializer instead.
  moduleNameMapper: {
    '^\\./initializers$': '<rootDir>/node_modules/react-native-reanimated/src/initializers.ts',
  },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-navigation|lucide-react-native|react-native-.*|@gorhom|@shopify)/)',
  ],
};
