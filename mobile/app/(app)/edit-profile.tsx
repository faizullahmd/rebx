import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  changeMyPassword,
  fetchMyProfile,
  updateMyProfile,
} from "@/api/profile";
import { useAuth } from "@/auth/AuthContext";
import { colors } from "@/theme/colors";

export default function EditProfileScreen() {
  const { user, refreshUser } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [changingPw, setChangingPw] = useState(false);

  const [name, setName] = useState(user?.name || "");
  const [username, setUsername] = useState(user?.username || "");
  const [phone, setPhone] = useState("");
  const [agencyName, setAgencyName] = useState("");
  const [licenseNo, setLicenseNo] = useState("");
  const [bio, setBio] = useState("");
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);
  const [companyName, setCompanyName] = useState("");
  const [website, setWebsite] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  useEffect(() => {
    void (async () => {
      try {
        const data = await fetchMyProfile();
        setName(data.name);
        setUsername(data.username || "");
        if (data.agentProfile) {
          setPhone(data.agentProfile.phone || "");
          setAgencyName(data.agentProfile.agencyName || "");
          setLicenseNo(data.agentProfile.licenseNo || "");
          setBio(data.agentProfile.bio || "");
          setWhatsappOptIn(Boolean(data.agentProfile.whatsappOptIn));
        } else if (data.developerProfile) {
          setCompanyName(data.developerProfile.companyName || "");
          setPhone(data.developerProfile.phone || "");
          setWebsite(data.developerProfile.website || "");
        } else if (data.customerProfile) {
          setPhone(data.customerProfile.phone || "");
        }
      } catch (err) {
        setBanner({
          type: "err",
          text: err instanceof Error ? err.message : "Failed to load profile.",
        });
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function handleSaveProfile() {
    setBanner(null);
    setSaving(true);
    try {
      await updateMyProfile({
        name,
        username: username.trim() || undefined,
        phone: phone.trim(),
        agencyName: agencyName.trim(),
        licenseNo: licenseNo.trim(),
        bio: bio.trim(),
        whatsappOptIn,
        companyName: companyName.trim(),
        website: website.trim(),
      });
      await refreshUser();
      setBanner({ type: "ok", text: "Profile updated successfully!" });
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to save profile.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword() {
    setBanner(null);
    if (!currentPassword || newPassword.length < 8) {
      setBanner({
        type: "err",
        text: "Enter your current password and a new password (min 8 chars, letter + number).",
      });
      return;
    }
    setChangingPw(true);
    try {
      const res = await changeMyPassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setBanner({ type: "ok", text: res.message });
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Password change failed.",
      });
    } finally {
      setChangingPw(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.emerald} />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {banner ? (
        <View
          style={[
            styles.banner,
            banner.type === "ok" ? styles.bannerOk : styles.bannerErr,
          ]}
        >
          <Ionicons
            name={banner.type === "ok" ? "checkmark-circle" : "alert-circle"}
            size={16}
            color={banner.type === "ok" ? colors.emeraldText : "#B91C1C"}
          />
          <Text
            style={[
              styles.bannerText,
              { color: banner.type === "ok" ? colors.emeraldText : "#B91C1C" },
            ]}
          >
            {banner.text}
          </Text>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Account Details</Text>

        <Text style={styles.label}>Full Name</Text>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          placeholder="Your full name"
          placeholderTextColor={colors.slate400}
        />

        {(user?.role === "AGENT" || user?.role === "DEVELOPER") && (
          <>
            <Text style={styles.label}>Username (Portfolio URL)</Text>
            <TextInput
              style={styles.input}
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
              placeholder="e.g. rahul-estates"
              placeholderTextColor={colors.slate400}
            />
          </>
        )}

        <Text style={styles.label}>Phone Number</Text>
        <TextInput
          style={styles.input}
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          placeholder="+91 ..."
          placeholderTextColor={colors.slate400}
        />

        {user?.role === "AGENT" && (
          <>
            <Text style={styles.label}>Agency Name</Text>
            <TextInput
              style={styles.input}
              value={agencyName}
              onChangeText={setAgencyName}
              placeholder="Your brokerage / agency"
              placeholderTextColor={colors.slate400}
            />
            <Text style={styles.label}>License / RERA No.</Text>
            <TextInput
              style={styles.input}
              value={licenseNo}
              onChangeText={setLicenseNo}
              placeholder="Optional license number"
              placeholderTextColor={colors.slate400}
            />
            <Text style={styles.label}>Bio</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              value={bio}
              onChangeText={setBio}
              multiline
              placeholder="Tell clients about your expertise..."
              placeholderTextColor={colors.slate400}
            />
            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>WhatsApp Lead Alerts</Text>
              <Switch
                value={whatsappOptIn}
                onValueChange={setWhatsappOptIn}
                trackColor={{ true: colors.emerald, false: "#CBD5E1" }}
              />
            </View>
          </>
        )}

        {user?.role === "DEVELOPER" && (
          <>
            <Text style={styles.label}>Company Name</Text>
            <TextInput
              style={styles.input}
              value={companyName}
              onChangeText={setCompanyName}
              placeholder="Company name"
              placeholderTextColor={colors.slate400}
            />
            <Text style={styles.label}>Website</Text>
            <TextInput
              style={styles.input}
              value={website}
              onChangeText={setWebsite}
              autoCapitalize="none"
              placeholder="https://..."
              placeholderTextColor={colors.slate400}
            />
          </>
        )}

        <Pressable
          style={[styles.primaryBtn, saving && styles.disabled]}
          onPress={() => void handleSaveProfile()}
          disabled={saving}
        >
          <Text style={styles.primaryText}>
            {saving ? "Saving..." : "Save Profile"}
          </Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Change Password</Text>

        <Text style={styles.label}>Current Password</Text>
        <TextInput
          style={styles.input}
          value={currentPassword}
          onChangeText={setCurrentPassword}
          secureTextEntry
          placeholder="Enter current password"
          placeholderTextColor={colors.slate400}
        />

        <Text style={styles.label}>New Password</Text>
        <TextInput
          style={styles.input}
          value={newPassword}
          onChangeText={setNewPassword}
          secureTextEntry
          placeholder="Min 8 chars, letter + number"
          placeholderTextColor={colors.slate400}
        />

        <Pressable
          style={[styles.darkBtn, changingPw && styles.disabled]}
          onPress={() => void handleChangePassword()}
          disabled={changingPw}
        >
          <Text style={styles.darkText}>
            {changingPw ? "Updating..." : "Update Password"}
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  content: { padding: 14, paddingBottom: 32, gap: 14 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
  },
  bannerOk: { backgroundColor: colors.emeraldSoft, borderColor: "#A7F3D0" },
  bannerErr: { backgroundColor: "#FEF2F2", borderColor: "#FECACA" },
  bannerText: { flex: 1, fontSize: 13, fontWeight: "600" },
  card: {
    backgroundColor: colors.white,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: colors.charcoal,
    marginBottom: 10,
  },
  label: { fontSize: 12, fontWeight: "700", color: colors.slate600, marginBottom: 5 },
  input: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.charcoal,
    backgroundColor: "#F8FAFC",
    marginBottom: 12,
  },
  textArea: { minHeight: 80, textAlignVertical: "top" },
  switchRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  switchLabel: { fontSize: 14, fontWeight: "600", color: colors.charcoal },
  primaryBtn: {
    backgroundColor: colors.emerald,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: "center",
  },
  primaryText: { color: colors.white, fontSize: 14, fontWeight: "700" },
  darkBtn: {
    backgroundColor: colors.charcoal,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: "center",
  },
  darkText: { color: colors.white, fontSize: 14, fontWeight: "700" },
  disabled: { opacity: 0.6 },
});
