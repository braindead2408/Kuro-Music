import React, { useEffect, useState } from "react";
import { BackHandler, StyleSheet, View } from "react-native";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { DarkTheme, NavigationContainer } from "@react-navigation/native";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { SlideInRight, SlideOutRight } from "react-native-reanimated";
import { SafeAreaProvider } from "react-native-safe-area-context";
import TrackPlayer, { Event, useTrackPlayerEvents } from "react-native-track-player";
import { AddToPlaylistModal } from "./src/components/AddToPlaylistModal";
import { GlassTabBar } from "./src/components/GlassTabBar";
import { MiniPlayer } from "./src/components/MiniPlayer";
import { NowPlayingSheet } from "./src/components/NowPlayingSheet";
import { ToastBanner } from "./src/components/ToastBanner";
import { TrackActionsModal } from "./src/components/TrackActionsModal";
import { ConnectScreen } from "./src/screens/ConnectScreen";
import { HomeScreen } from "./src/screens/HomeScreen";
import { JamSessionModal } from "./src/screens/JamSessionScreen";
import { LibraryScreen } from "./src/screens/LibraryScreen";
import { SearchScreen } from "./src/screens/SearchScreen";
import { SettingsScreen } from "./src/screens/SettingsScreen";
import { YTMWelcomeScreen } from "./src/screens/YTMWelcomeScreen";
import { YTMusicScreen } from "./src/screens/YTMusicScreen";
import { refreshDiscoveryUrl } from "./src/api/client";
import { isStandaloneYtm } from "./src/config/variant";
import { audioPlayer } from "./src/services/audioPlayer";
import { checkAndFetchOtaUpdate } from "./src/services/otaUpdates";
import { telemetry } from "./src/services/telemetry";
import { useAppStore } from "./src/store/useAppStore";
import { theme, useTheme } from "./src/theme/tokens";
import type { UnifiedTrack } from "./src/types/music";

const Tab = createBottomTabNavigator();

const KuroNavTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: theme.colors.bg.base,
    card: theme.colors.bg.elevated,
    text: theme.colors.text.primary,
    border: theme.colors.glass.borderSubtle,
    primary: theme.colors.accent.default,
  },
};

const MainShell: React.FC<{ onOpenConnect: () => void }> = ({ onOpenConnect }) => {
  const activeTheme = useTheme();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [jamOpen, setJamOpen] = useState(false);

  useEffect(() => {
    telemetry.setScreen(settingsOpen ? "Settings" : jamOpen ? "Jam" : "Home");
  }, [settingsOpen, jamOpen]);

  useEffect(() => {
    if (!settingsOpen) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setSettingsOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [settingsOpen]);

  useTrackPlayerEvents([Event.PlaybackActiveTrackChanged], async (event) => {
    if (event.track && "kuroTrack" in event.track) {
      const kuroTrack = (event.track as { kuroTrack?: UnifiedTrack }).kuroTrack;
      if (kuroTrack) {
        await audioPlayer.syncActiveTrack(kuroTrack);
      }
    }
  });

  useEffect(() => {
    TrackPlayer.getActiveTrack()
      .then((t) => {
        if (t && "kuroTrack" in t) {
          const kuroTrack = (t as { kuroTrack?: UnifiedTrack }).kuroTrack;
          if (kuroTrack) {
            audioPlayer.syncActiveTrack(kuroTrack);
          }
        }
      })
      .catch(() => {});
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: activeTheme.colors.bg.base }}>
      <Tab.Navigator
        detachInactiveScreens={false}
        tabBar={(props) => <GlassTabBar {...props} />}
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: activeTheme.colors.bg.base },
        }}
      >
        <Tab.Screen name="Home" options={{ tabBarLabel: "Home" }}>
          {() => (
            <HomeScreen
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenJam={isStandaloneYtm ? undefined : () => setJamOpen(true)}
            />
          )}
        </Tab.Screen>
        <Tab.Screen
          name="YTMusic"
          component={YTMusicScreen}
          options={{ tabBarLabel: "YT Music" }}
        />
        <Tab.Screen
          name="Search"
          component={SearchScreen}
          options={{ tabBarLabel: "Search" }}
        />
        <Tab.Screen name="Library" options={{ tabBarLabel: "Library" }}>
          {() => (
            <LibraryScreen
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenJam={isStandaloneYtm ? undefined : () => setJamOpen(true)}
            />
          )}
        </Tab.Screen>
      </Tab.Navigator>

      <MiniPlayer />
      <NowPlayingSheet />

      {settingsOpen && (
        <Animated.View
          entering={SlideInRight.duration(200)}
          exiting={SlideOutRight.duration(180)}
          style={[StyleSheet.absoluteFill, { zIndex: 50, elevation: 24 }]}
        >
          <SettingsScreen
            onOpenConnect={() => {
              setSettingsOpen(false);
              onOpenConnect();
            }}
            onOpenJam={
              isStandaloneYtm
                ? undefined
                : () => {
                    setSettingsOpen(false);
                    setJamOpen(true);
                  }
            }
            onClose={() => setSettingsOpen(false)}
          />
        </Animated.View>
      )}

      {!isStandaloneYtm && (
        <JamSessionModal visible={jamOpen} onClose={() => setJamOpen(false)} />
      )}
      <TrackActionsModal />
      <AddToPlaylistModal />
      <ToastBanner />
    </View>
  );
};

export default function App() {
  const activeTheme = useTheme();
  const activeProfileId = useAppStore((s) => s.activeProfileId);
  const offlineOnlyMode = useAppStore((s) => s.offlineOnlyMode);
  const ytmSession = useAppStore((s) => s.ytmSession);
  const ytmOnboardingDismissed = useAppStore((s) => s.ytmOnboardingDismissed);
  const [showConnectModal, setShowConnectModal] = useState(false);

  useEffect(() => {
    checkAndFetchOtaUpdate(true).catch(() => {});
    telemetry.start();
    return () => telemetry.stop();
  }, []);

  const needsStandaloneWelcome =
    isStandaloneYtm && !ytmSession && !ytmOnboardingDismissed;
  const needsOnboarding = !isStandaloneYtm && !activeProfileId && !offlineOnlyMode;

  useEffect(() => {
    if (!isStandaloneYtm && activeProfileId && !offlineOnlyMode) {
      refreshDiscoveryUrl().catch(() => {});
    }
  }, [activeProfileId, offlineOnlyMode]);

  const navTheme = {
    ...KuroNavTheme,
    colors: {
      ...KuroNavTheme.colors,
      background: activeTheme.colors.bg.base,
      card: activeTheme.colors.bg.elevated,
      border: activeTheme.colors.glass.borderSubtle,
      primary: activeTheme.colors.accent.default,
    },
  };

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: activeTheme.colors.bg.base }}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        <NavigationContainer
          theme={navTheme}
          onStateChange={(navState) => {
            const route = navState?.routes?.[navState.index ?? 0];
            if (route?.name) telemetry.setScreen(route.name);
          }}
        >
          {needsStandaloneWelcome ? (
            <YTMWelcomeScreen />
          ) : needsOnboarding || showConnectModal ? (
            <ConnectScreen onDone={() => setShowConnectModal(false)} />
          ) : (
            <MainShell onOpenConnect={() => setShowConnectModal(true)} />
          )}
        </NavigationContainer>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
