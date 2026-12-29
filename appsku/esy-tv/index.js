// index.js — React Native entry point. The registered name must match
// the interactive component id in manifest.toml (com.esy.tv.main).
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);
