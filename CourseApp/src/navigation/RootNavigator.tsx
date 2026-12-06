import React, { useMemo } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { DarkTheme, DefaultTheme, NavigationContainer, Theme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createDrawerNavigator } from '@react-navigation/drawer';
import { useAuth } from '../state/AuthProvider';
import { AppDataProvider } from '../state/AppDataProvider';
import { useTheme } from '../theme/ThemeProvider';
import { fonts } from '../theme/tokens';
import { APP_NAME } from '../config/app';
import { ChatScreen, WIDE_BREAKPOINT } from '../screens/ChatScreen';
import { VoiceScreen } from '../screens/VoiceScreen';
import { ProjectEditorScreen, ProjectScreen, ProjectsScreen } from '../screens/ProjectsScreens';
import { LibraryScreen } from '../screens/LibraryScreen';
import { TaskScreen, TasksScreen } from '../screens/TasksScreens';
import { TaskEditorScreen } from '../screens/TaskEditorScreen';
import { MemoryScreen } from '../screens/MemoryScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { WelcomeScreen } from '../screens/auth/WelcomeScreen';
import { ServerScreen } from '../screens/auth/ServerScreen';
import { SignInScreen, SignUpScreen, SplashScreen, UnreachableScreen } from '../screens/auth/StatusScreens';
import { Sidebar } from './Sidebar';
import type { DrawerParamList, RootStackParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Drawer = createDrawerNavigator<DrawerParamList>();

const SIDEBAR_WIDTH = 300;

function MainDrawer() {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const wide = Platform.OS === 'web' && width >= WIDE_BREAKPOINT;
  return (
    <Drawer.Navigator
      drawerContent={(props) => <Sidebar {...props} />}
      screenOptions={{
        headerShown: false,
        drawerType: wide ? 'permanent' : 'front',
        drawerStyle: {
          width: wide ? SIDEBAR_WIDTH : Math.min(SIDEBAR_WIDTH + 20, width * 0.86),
          backgroundColor: colors.surface,
          borderRightWidth: wide ? 1 : 0,
          borderRightColor: colors.border,
        },
        overlayColor: colors.scrim,
        swipeEdgeWidth: 48,
        sceneStyle: { backgroundColor: colors.ground },
      }}
    >
      <Drawer.Screen name="Chat" component={ChatScreen} options={{ title: APP_NAME }} />
    </Drawer.Navigator>
  );
}

function SignedInStack() {
  return (
    <AppDataProvider>
      <Stack.Navigator screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
        <Stack.Screen name="Main" component={MainDrawer} />
        <Stack.Screen name="Voice" component={VoiceScreen} options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
        <Stack.Screen name="Projects" component={ProjectsScreen} />
        <Stack.Screen name="Project" component={ProjectScreen} />
        <Stack.Screen name="ProjectEditor" component={ProjectEditorScreen} options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
        <Stack.Screen name="Library" component={LibraryScreen} />
        <Stack.Screen name="Tasks" component={TasksScreen} />
        <Stack.Screen name="Task" component={TaskScreen} />
        <Stack.Screen name="TaskEditor" component={TaskEditorScreen} options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
        <Stack.Screen name="Memory" component={MemoryScreen} />
        <Stack.Screen name="Settings" component={SettingsScreen} />
        <Stack.Screen name="Server" component={ServerScreen} />
      </Stack.Navigator>
    </AppDataProvider>
  );
}

export function RootNavigator() {
  const { colors, scheme } = useTheme();
  const { status } = useAuth();

  const navTheme = useMemo<Theme>(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.accent,
        background: colors.ground,
        card: colors.ground,
        text: colors.text,
        border: colors.border,
        notification: colors.accent,
      },
      fonts: {
        regular: { fontFamily: fonts.regular, fontWeight: '400' },
        medium: { fontFamily: fonts.medium, fontWeight: '500' },
        bold: { fontFamily: fonts.semibold, fontWeight: '600' },
        heavy: { fontFamily: fonts.semibold, fontWeight: '600' },
      },
    };
  }, [colors, scheme]);

  if (status === 'loading') return <SplashScreen />;

  return (
    <NavigationContainer theme={navTheme} documentTitle={{ formatter: (options) => (options?.title ? `${options.title} · ${APP_NAME}` : APP_NAME) }}>
      {status === 'signedIn' ? (
        <SignedInStack />
      ) : status === 'unreachable' ? (
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Unreachable" component={UnreachableScreen} />
          <Stack.Screen name="Server" component={ServerScreen} />
        </Stack.Navigator>
      ) : (
        <Stack.Navigator screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
          <Stack.Screen name="Welcome" component={WelcomeScreen} />
          <Stack.Screen name="SignIn" component={SignInScreen} />
          <Stack.Screen name="SignUp" component={SignUpScreen} />
          <Stack.Screen name="Server" component={ServerScreen} />
        </Stack.Navigator>
      )}
    </NavigationContainer>
  );
}
