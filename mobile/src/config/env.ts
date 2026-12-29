import Constants from "expo-constants";
import { Platform } from "react-native";

const DEV_BACKEND_PORT = 3000;

function extractHostFromUri(uri: string | undefined | null): string | null {
  if (!uri) return null;
  const cleaned = uri.replace(/^[a-zA-Z]+:\/\//, "").split("/")[0];
  const host = cleaned.split(":")[0]?.trim();
  if (!host || host === "localhost" || host === "127.0.0.1") {
    return null;
  }
  return host;
}

/**
 * Resolves the RebX backend base URL:
 * 1. Explicit EXPO_PUBLIC_API_URL (if set in mobile/.env)
 * 2. In dev, automatically reuses the Metro bundler's LAN IP so physical phones
 *    in Expo Go reach the laptop's Next.js server without hardcoded IPs.
 * 3. Only falls back to 10.0.2.2 (Android emulator) or localhost (iOS sim/web)
 *    when no LAN host is advertised.
 */
export function resolveApiBaseUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, "");
  }

  const hostUri =
    Constants.expoConfig?.hostUri ??
    (Constants as { manifest2?: { extra?: { expoGo?: { debuggerHost?: string } } } })
      .manifest2?.extra?.expoGo?.debuggerHost ??
    null;

  const detectedHost = extractHostFromUri(hostUri);
  if (detectedHost) {
    return `http://${detectedHost}:${DEV_BACKEND_PORT}`;
  }

  if (Platform.OS === "android") {
    return `http://10.0.2.2:${DEV_BACKEND_PORT}`;
  }
  return `http://localhost:${DEV_BACKEND_PORT}`;
}

export const API_BASE_URL = resolveApiBaseUrl();
