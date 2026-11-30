/**
 * @format
 */
import { AppRegistry } from 'react-native';
import { enableFreeze } from 'react-native-screens';
import App from './App';
import { name as appName } from './app.json';

// Hidden screens in the native stack don't re-render.
enableFreeze(true);

AppRegistry.registerComponent(appName, () => App);
