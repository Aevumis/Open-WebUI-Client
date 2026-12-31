import { Stack } from "expo-router";
import React, { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { migrateLegacyData } from "../lib/migrate";

export default function RootLayout() {
  useEffect(() => void migrateLegacyData(), []);
  return (
    <SafeAreaProvider>
      <ErrorBoundary name="Root">
        <Stack screenOptions={{ headerShown: false }} />
      </ErrorBoundary>
      <Toast />
    </SafeAreaProvider>
  );
}
