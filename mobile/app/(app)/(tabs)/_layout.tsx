import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "@/theme/colors";

export default function TabsLayout() {
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        headerStyle: {
          backgroundColor: colors.white,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        },
        headerTintColor: colors.charcoal,
        headerTitleStyle: { fontWeight: "700", fontSize: 17, color: colors.charcoal },
        headerShadowVisible: false,
        tabBarActiveTintColor: colors.emerald,
        tabBarInactiveTintColor: "#94A3B8",
        tabBarStyle: {
          backgroundColor: colors.white,
          borderTopColor: "#E2E8F0",
          borderTopWidth: 1,
          height: 64 + insets.bottom,
          paddingBottom: 9 + insets.bottom,
          paddingTop: 7,
          elevation: 8,
          shadowColor: "#0F172A",
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: 0.06,
          shadowRadius: 8,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: "600",
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Explore",
          headerShown: false,
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons
              name={focused ? "home" : "home-outline"}
              size={size - 1}
              color={focused ? colors.emerald : "#94A3B8"}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="deals"
        options={{
          title: "Deals",
          headerTitle: "Deals & Inquiries",
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons
              name={focused ? "chatbubbles" : "chatbubbles-outline"}
              size={size - 1}
              color={focused ? colors.emerald : "#94A3B8"}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="videos"
        options={{
          title: "Videos",
          headerTitle: "Property Videos",
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons
              name={focused ? "play-circle" : "play-circle-outline"}
              size={size}
              color={focused ? colors.emerald : "#94A3B8"}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="blog"
        options={{
          title: "Blog",
          headerTitle: "REBX Insights",
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons
              name={focused ? "newspaper" : "newspaper-outline"}
              size={size - 1}
              color={focused ? colors.emerald : "#94A3B8"}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          headerTitle: "My Account",
          tabBarIcon: ({ color, focused, size }) => (
            <Ionicons
              name={focused ? "person" : "person-outline"}
              size={size - 1}
              color={focused ? colors.emerald : "#94A3B8"}
            />
          ),
        }}
      />
    </Tabs>
  );
}
