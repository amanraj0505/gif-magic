import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import HomeScreen from '../screens/HomeScreen';
import { color } from '../theme';
import type { RootStackParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();

/**
 * Home renders eagerly; the other screens are required on first navigation so their modules
 * (Skia preview, video player, bottom sheet) don't cost cold start.
 */
export function RootNavigator() {
  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: color.bg },
        animation: 'slide_from_right',
      }}
    >
      <Stack.Screen name="Home" component={HomeScreen} />
      <Stack.Screen
        name="Trim"
        getComponent={() => require('../screens/TrimScreen').default}
      />
      <Stack.Screen
        name="Studio"
        getComponent={() => require('../screens/StudioScreen').default}
      />
      <Stack.Screen
        name="Done"
        getComponent={() => require('../screens/DoneScreen').default}
      />
      <Stack.Screen
        name="Licenses"
        getComponent={() => require('../screens/LicensesScreen').default}
      />
    </Stack.Navigator>
  );
}
