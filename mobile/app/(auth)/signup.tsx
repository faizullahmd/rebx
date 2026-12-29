import { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Link } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "@/auth/AuthContext";
import RebxLogo from "@/components/RebxLogo";
import { colors } from "@/theme/colors";

type SignupRole = "CUSTOMER" | "AGENT" | "DEVELOPER";

const ROLES: Array<{
  key: SignupRole;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: "CUSTOMER", label: "Customer", icon: "person-outline" },
  { key: "AGENT", label: "Agent", icon: "briefcase-outline" },
  { key: "DEVELOPER", label: "Developer", icon: "business-outline" },
];

export default function SignupScreen() {
  const { register } = useAuth();
  const [role, setRole] = useState<SignupRole>("CUSTOMER");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [username, setUsername] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSignup() {
    setError(null);
    if (name.trim().length < 2) {
      setError("Please enter your full name.");
      return;
    }
    if (!email.trim()) {
      setError("Please enter a valid email.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters with letters and numbers.");
      return;
    }
    if ((role === "AGENT" || role === "DEVELOPER") && !username.trim()) {
      setError("Username is required for Agent and Developer accounts.");
      return;
    }
    if (role === "DEVELOPER" && !companyName.trim()) {
      setError("Company name is required for Developer accounts.");
      return;
    }

    setSubmitting(true);
    try {
      await register({
        name,
        email,
        password,
        role,
        username: role === "CUSTOMER" ? undefined : username,
        companyName: role === "DEVELOPER" ? companyName : undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Account creation failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.logoWrap}>
            <RebxLogo height={30} />
          </View>
          <View style={styles.card}>
            <Text style={styles.title}>Create REBX Account</Text>
            <Text style={styles.subtitle}>
              Join as a Customer, Agent, or Developer.
            </Text>

            {error ? (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle" size={16} color="#B91C1C" />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <Text style={styles.label}>Account Type</Text>
            <View style={styles.roleRow}>
              {ROLES.map((item) => {
                const active = role === item.key;
                return (
                  <Pressable
                    key={item.key}
                    onPress={() => setRole(item.key)}
                    style={[styles.roleChip, active && styles.roleChipActive]}
                  >
                    <Ionicons
                      name={item.icon}
                      size={16}
                      color={active ? colors.emeraldText : colors.slate600}
                    />
                    <Text
                      style={[
                        styles.roleChipText,
                        active && styles.roleChipTextActive,
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.label}>Full Name</Text>
            <View style={styles.inputWrap}>
              <Ionicons name="person-outline" size={18} color={colors.slate400} />
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                placeholder="Your full name"
                placeholderTextColor={colors.slate400}
              />
            </View>

            <Text style={styles.label}>Email</Text>
            <View style={styles.inputWrap}>
              <Ionicons name="mail-outline" size={18} color={colors.slate400} />
              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={colors.slate400}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            {(role === "AGENT" || role === "DEVELOPER") && (
              <>
                <Text style={styles.label}>Username (public portfolio)</Text>
                <View style={styles.inputWrap}>
                  <Ionicons name="at-outline" size={18} color={colors.slate400} />
                  <TextInput
                    style={styles.input}
                    value={username}
                    onChangeText={setUsername}
                    placeholder="e.g. rahul-estates"
                    placeholderTextColor={colors.slate400}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                </View>
              </>
            )}

            {role === "DEVELOPER" && (
              <>
                <Text style={styles.label}>Company Name</Text>
                <View style={styles.inputWrap}>
                  <Ionicons name="business-outline" size={18} color={colors.slate400} />
                  <TextInput
                    style={styles.input}
                    value={companyName}
                    onChangeText={setCompanyName}
                    placeholder="Developer company name"
                    placeholderTextColor={colors.slate400}
                  />
                </View>
              </>
            )}

            <Text style={styles.label}>Password</Text>
            <View style={styles.inputWrap}>
              <Ionicons name="lock-closed-outline" size={18} color={colors.slate400} />
              <TextInput
                style={styles.input}
                value={password}
                onChangeText={setPassword}
                placeholder="Min 8 chars, letter + number"
                placeholderTextColor={colors.slate400}
                secureTextEntry={!showPassword}
              />
              <Pressable onPress={() => setShowPassword((p) => !p)} hitSlop={8}>
                <Ionicons
                  name={showPassword ? "eye-off-outline" : "eye-outline"}
                  size={19}
                  color={colors.slate600}
                />
              </Pressable>
            </View>

            <Pressable
              style={[styles.button, submitting && styles.buttonDisabled]}
              onPress={handleSignup}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator color={colors.white} />
              ) : (
                <Text style={styles.buttonText}>Create Account</Text>
              )}
            </Pressable>

            <View style={styles.footerRow}>
              <Text style={styles.footerText}>Already have an account? </Text>
              <Link href="/(auth)/login" style={styles.footerLink}>
                Sign in
              </Link>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { flex: 1, backgroundColor: colors.surface },
  scroll: { flexGrow: 1, justifyContent: "center", padding: 20 },
  logoWrap: { alignItems: "center", marginBottom: 18 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 24,
    padding: 22,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 14,
    elevation: 3,
  },
  title: { fontSize: 22, fontWeight: "800", color: colors.slate900 },
  subtitle: { marginTop: 4, fontSize: 13, color: colors.slate600, marginBottom: 16 },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#FEF2F2",
    borderColor: "#FECACA",
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 14,
  },
  errorText: { flex: 1, color: "#B91C1C", fontSize: 13 },
  label: { fontSize: 13, fontWeight: "600", color: colors.slate900, marginBottom: 6 },
  roleRow: { flexDirection: "row", gap: 8, marginBottom: 14 },
  roleChip: {
    flex: 1,
    flexDirection: "row",
    gap: 5,
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 11,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F8FAFC",
  },
  roleChipActive: {
    backgroundColor: colors.emeraldSoft,
    borderColor: colors.emerald,
  },
  roleChipText: { fontSize: 12, fontWeight: "600", color: colors.slate600 },
  roleChipTextActive: { color: colors.emeraldText },
  inputWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 12,
    paddingHorizontal: 12,
    marginBottom: 12,
    backgroundColor: "#F8FAFC",
  },
  input: { flex: 1, paddingVertical: 11, fontSize: 15, color: colors.slate900 },
  button: {
    marginTop: 6,
    backgroundColor: colors.emerald,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  buttonDisabled: { opacity: 0.65 },
  buttonText: { color: colors.white, fontSize: 15, fontWeight: "700" },
  footerRow: { marginTop: 16, flexDirection: "row", justifyContent: "center" },
  footerText: { fontSize: 13, color: colors.slate600 },
  footerLink: { fontSize: 13, fontWeight: "700", color: colors.emerald },
});
