import { Stack } from "expo-router";
import { colors } from "@/theme/colors";

const headerDefaults = {
  headerShown: true,
  headerStyle: { backgroundColor: colors.white },
  headerTintColor: colors.charcoal,
  headerTitleStyle: { fontWeight: "700" as const, color: colors.charcoal },
  headerShadowVisible: true,
};

export default function AppLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.surface },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen
        name="search"
        options={{
          ...headerDefaults,
          title: "Search Properties",
          presentation: "modal",
        }}
      />
      <Stack.Screen
        name="listing/[id]"
        options={{ ...headerDefaults, title: "Property Details" }}
      />
      <Stack.Screen
        name="blog/[slug]"
        options={{ ...headerDefaults, title: "REBX Blog" }}
      />
      <Stack.Screen
        name="deal/[id]"
        options={{ ...headerDefaults, title: "Deal & Chat" }}
      />
      <Stack.Screen
        name="shortlist"
        options={{ ...headerDefaults, title: "My Shortlist" }}
      />
      <Stack.Screen
        name="site-visits"
        options={{ ...headerDefaults, title: "My Site Visits" }}
      />
      <Stack.Screen
        name="my-listings"
        options={{ ...headerDefaults, title: "My Properties" }}
      />
      <Stack.Screen
        name="create-listing"
        options={{ ...headerDefaults, title: "Add New Property" }}
      />
      <Stack.Screen
        name="edit-listing/[id]"
        options={{ ...headerDefaults, title: "Edit Property" }}
      />
      <Stack.Screen
        name="listing-videos/[id]"
        options={{ ...headerDefaults, title: "Property Videos" }}
      />
      <Stack.Screen
        name="edit-profile"
        options={{ ...headerDefaults, title: "Edit Profile & Password" }}
      />
      <Stack.Screen
        name="portfolio/[username]"
        options={{ ...headerDefaults, title: "Portfolio" }}
      />
      <Stack.Screen
        name="admin"
        options={{ ...headerDefaults, title: "Admin Panel" }}
      />
    </Stack>
  );
}
