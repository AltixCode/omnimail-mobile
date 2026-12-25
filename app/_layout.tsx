import React, { useEffect, useState } from "react";
import { Sentry } from "../src/services/errorTracking";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { View, ActivityIndicator, StyleSheet, AppState } from "react-native";
import * as Notifications from "expo-notifications";
import { ThemeProvider, useTheme } from "../src/context/ThemeContext";
import { AuthProvider, useAuth } from "../src/context/AuthContext";
import { PreferencesProvider } from "../src/context/PreferencesContext";
import {
  registerBackgroundNotificationTask,
  setupNotificationCategoriesAsync,
  handleNotificationResponse,
  ensurePushRegistrationAsync,
  syncBadgeAsync,
} from "../src/services/notifications";
import LoginScreen from "./login";
import { Toaster } from "../src/components/Toaster";
import { setFailureReporter, errorMessage } from "../src/services/feedback";
import { api, ApiError } from "../src/services/api";

// Final action failures go to the server's activity log (Settings → Activity),
// best effort: when we are offline this fails too, and that is fine.
setFailureReporter((label, err, meta) => {
  if (err instanceof ApiError && err.status === 401) return;
  void api.logs
    .report({
      action: label.slice(0, 100),
      status: "failure",
      message: `${label} failed in the app: ${errorMessage(err)}`,
      accountId: meta.accountId ?? undefined,
      correlationId: meta.correlationId,
      details: err instanceof ApiError ? { status: err.status, retryable: err.retryable } : undefined,
    })
    .catch(() => {});
});

function RootNavigation() {
  const { isAuthenticated, isLoading } = useAuth();
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const segments = useSegments();

  // A tap that launched the app waits here until the user is signed in.
  const [pendingPath, setPendingPath] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated || isLoading) return;
    void ensurePushRegistrationAsync();
    void syncBadgeAsync();
    // Leaving the app is when the user has finished reading.
    const subscription = AppState.addEventListener("change", () => void syncBadgeAsync());
    return () => subscription.remove();
  }, [isAuthenticated, isLoading]);

  useEffect(() => {
    if (!isAuthenticated || isLoading || !pendingPath) return;
    router.push(pendingPath as any);
    setPendingPath(null);
  }, [isAuthenticated, isLoading, pendingPath, router]);

  // Notification response listener for interactive actions & navigation
  useEffect(() => {
    setupNotificationCategoriesAsync();
    registerBackgroundNotificationTask();

    const responseSubscription = Notifications.addNotificationResponseReceivedListener(
      (response) => handleNotificationResponse(response, setPendingPath),
    );
    // The tap that cold-started the app happened before the listener existed.
    const launched = Notifications.getLastNotificationResponse();
    if (launched && handleNotificationResponse(launched, setPendingPath)) {
      Notifications.clearLastNotificationResponse();
    }

    return () => {
      responseSubscription.remove();
    };
  }, []);

  if (isLoading) {
    return (
      <View style={[styles.loadingScreen, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (!isAuthenticated) {
    return (
      <>
        <StatusBar style={isDark ? "light" : "dark"} />
        <LoginScreen />
      </>
    );
  }

  return (
    <>
      <StatusBar style={isDark ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="message/[id]"
          options={{
            headerShown: false,
            presentation: "card",
          }}
        />
        <Stack.Screen
          name="preferences"
          options={{
            headerShown: false,
            presentation: "card",
          }}
        />
        <Stack.Screen
          name="filters"
          options={{
            headerShown: false,
            presentation: "card",
          }}
        />
        <Stack.Screen
          name="folders"
          options={{
            headerShown: false,
            presentation: "card",
          }}
        />
        <Stack.Screen
          name="vacation"
          options={{
            headerShown: false,
            presentation: "card",
          }}
        />
        <Stack.Screen
          name="source"
          options={{
            headerShown: false,
            presentation: "card",
          }}
        />
        <Stack.Screen
          name="activity"
          options={{
            headerShown: false,
            presentation: "card",
          }}
        />
        <Stack.Screen
          name="compose"
          options={{
            headerShown: false,
            presentation: "modal",
          }}
        />
      </Stack>
    </>
  );
}

function RootLayout() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <PreferencesProvider>
          <RootNavigation />
          <Toaster />
        </PreferencesProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

// Reports render errors and unhandled exceptions (a no-op when no DSN was built in).
export default Sentry.wrap(RootLayout);

const styles = StyleSheet.create({
  loadingScreen: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
