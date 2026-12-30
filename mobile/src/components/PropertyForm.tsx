import { useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { uploadMobileImage, type UpsertListingPayload } from "@/api/myListings";
import { resolveMediaUrl } from "@/utils/media";
import { colors } from "@/theme/colors";

function stepNumericValue(current: string, delta: number, allowEmptyOnZero = false): string {
  const numeric = Number(current.replace(/[^0-9.]/g, ""));
  const base = Number.isFinite(numeric) && current.trim() !== "" ? numeric : 0;
  const next = Math.max(0, base + delta);
  if (allowEmptyOnZero && next === 0) return "";
  return String(next);
}

function NumberStepperInput({
  value,
  onChangeText,
  step,
  placeholder,
  allowEmptyOnZero = false,
}: {
  value: string;
  onChangeText: (val: string) => void;
  step: number;
  placeholder: string;
  allowEmptyOnZero?: boolean;
}) {
  return (
    <View style={styles.stepperWrap}>
      <TextInput
        style={styles.stepperInput}
        value={value}
        onChangeText={onChangeText}
        keyboardType="numeric"
        placeholder={placeholder}
        placeholderTextColor={colors.slate400}
      />
      <View style={styles.stepperBtns}>
        <Pressable
          style={({ pressed }) => [
            styles.stepperBtn,
            styles.stepperBtnTop,
            pressed && styles.stepperBtnPressed,
          ]}
          onPress={() => onChangeText(stepNumericValue(value, step, allowEmptyOnZero))}
          accessibilityLabel={`Increase by ${step}`}
        >
          <Ionicons name="chevron-up" size={13} color={colors.slate600} />
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.stepperBtn,
            pressed && styles.stepperBtnPressed,
          ]}
          onPress={() => onChangeText(stepNumericValue(value, -step, allowEmptyOnZero))}
          accessibilityLabel={`Decrease by ${step}`}
        >
          <Ionicons name="chevron-down" size={13} color={colors.slate600} />
        </Pressable>
      </View>
    </View>
  );
}

const STATUSES: Array<"DRAFT" | "ACTIVE" | "UNDER_OFFER" | "SOLD"> = [
  "DRAFT",
  "ACTIVE",
  "UNDER_OFFER",
  "SOLD",
];
const TRANSACTIONS = ["FOR_SALE", "FOR_RENT", "FOR_LEASE", "AUCTION"];
const CATEGORIES = ["RESIDENTIAL", "COMMERCIAL", "LAND_PLOT", "INDUSTRIAL"];
const PROPERTY_TYPES = [
  "APARTMENT",
  "VILLA",
  "INDEPENDENT_HOUSE",
  "PENTHOUSE",
  "STUDIO",
  "OFFICE",
  "SHOP",
];

function ChipRow({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string;
  onChange: (val: string) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chipRow}
    >
      {options.map((opt) => {
        const active = value === opt;
        return (
          <Pressable
            key={opt}
            onPress={() => onChange(opt)}
            style={[styles.chip, active && styles.chipActive]}
          >
            <Text style={[styles.chipText, active && styles.chipTextActive]}>
              {opt.replace(/_/g, " ")}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export default function PropertyForm({
  initialValues,
  submitLabel,
  onSubmit,
  onDelete,
}: {
  initialValues?: Partial<UpsertListingPayload>;
  submitLabel: string;
  onSubmit: (payload: UpsertListingPayload) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const [title, setTitle] = useState(initialValues?.title ?? "");
  const [description, setDescription] = useState(initialValues?.description ?? "");
  const [price, setPrice] = useState(
    initialValues?.price !== undefined && initialValues?.price !== null
      ? String(initialValues.price)
      : ""
  );
  const [addressLine, setAddressLine] = useState(initialValues?.addressLine ?? "");
  const [city, setCity] = useState(initialValues?.city ?? "");
  const [state, setState] = useState(initialValues?.state ?? "");
  const [bedrooms, setBedrooms] = useState(
    initialValues?.bedrooms !== undefined && initialValues?.bedrooms !== null
      ? String(initialValues.bedrooms)
      : ""
  );
  const [bathrooms, setBathrooms] = useState(
    initialValues?.bathrooms !== undefined && initialValues?.bathrooms !== null
      ? String(initialValues.bathrooms)
      : ""
  );
  const [areaSqFt, setAreaSqFt] = useState(
    initialValues?.areaSqFt !== undefined && initialValues?.areaSqFt !== null
      ? String(initialValues.areaSqFt)
      : ""
  );
  const [status, setStatus] = useState<"DRAFT" | "ACTIVE" | "UNDER_OFFER" | "SOLD">(
    initialValues?.status ?? "DRAFT"
  );
  const [transactionType, setTransactionType] = useState(
    initialValues?.transactionType ?? "FOR_SALE"
  );
  const [propertyCategory, setPropertyCategory] = useState(
    initialValues?.propertyCategory ?? "RESIDENTIAL"
  );
  const [propertyType, setPropertyType] = useState(
    initialValues?.propertyType ?? "APARTMENT"
  );
  const [imageUrls, setImageUrls] = useState<string[]>(initialValues?.imageUrls ?? []);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handlePickPhoto() {
    setError(null);
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      setError("Gallery permission is required to upload property photos.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: false,
      allowsMultipleSelection: true,
      selectionLimit: 5,
      quality: 0.7,
      base64: true,
    });

    if (result.canceled || !result.assets?.length) return;

    setUploading(true);
    try {
      const uploaded: string[] = [];
      for (const asset of result.assets) {
        const url = await uploadMobileImage(asset);
        uploaded.push(url);
      }
      setImageUrls((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload photo.");
    } finally {
      setUploading(false);
    }
  }

  async function handleSave() {
    setError(null);
    if (title.trim().length < 4) {
      setError("Title must be at least 4 characters.");
      return;
    }
    if (description.trim().length < 10) {
      setError("Description must be at least 10 characters.");
      return;
    }
    if (!addressLine.trim() || !city.trim()) {
      setError("Address and city are required.");
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        title: title.trim(),
        description: description.trim(),
        price: price.trim() || null,
        addressLine: addressLine.trim(),
        city: city.trim(),
        state: state.trim(),
        bedrooms: bedrooms.trim() || null,
        bathrooms: bathrooms.trim() || null,
        areaSqFt: areaSqFt.trim() || null,
        status,
        transactionType,
        propertyCategory,
        propertyType,
        imageUrls,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save property.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <Text style={styles.label}>Title *</Text>
      <TextInput
        style={styles.input}
        value={title}
        onChangeText={setTitle}
        placeholder="e.g. 3 BHK Luxury Apartment in Gachibowli"
        placeholderTextColor={colors.slate400}
      />

      <Text style={styles.label}>Status</Text>
      <ChipRow
        options={STATUSES}
        value={status}
        onChange={(v) => setStatus(v as "DRAFT" | "ACTIVE" | "UNDER_OFFER" | "SOLD")}
      />

      <Text style={styles.label}>Transaction Type</Text>
      <ChipRow
        options={TRANSACTIONS}
        value={transactionType}
        onChange={setTransactionType}
      />

      <Text style={styles.label}>Category</Text>
      <ChipRow
        options={CATEGORIES}
        value={propertyCategory}
        onChange={setPropertyCategory}
      />

      <Text style={styles.label}>Property Type</Text>
      <ChipRow
        options={PROPERTY_TYPES}
        value={propertyType}
        onChange={setPropertyType}
      />

      <Text style={styles.label}>Price (INR, leave blank for Price on Request)</Text>
      <NumberStepperInput
        value={price}
        onChangeText={setPrice}
        step={100000}
        placeholder="e.g. 12500000"
        allowEmptyOnZero
      />

      <View style={styles.row3}>
        <View style={styles.col}>
          <Text style={styles.label}>Beds</Text>
          <NumberStepperInput
            value={bedrooms}
            onChangeText={setBedrooms}
            step={1}
            placeholder="3"
          />
        </View>
        <View style={styles.col}>
          <Text style={styles.label}>Baths</Text>
          <NumberStepperInput
            value={bathrooms}
            onChangeText={setBathrooms}
            step={1}
            placeholder="3"
          />
        </View>
        <View style={styles.col}>
          <Text style={styles.label}>Sq Ft</Text>
          <NumberStepperInput
            value={areaSqFt}
            onChangeText={setAreaSqFt}
            step={50}
            placeholder="1850"
          />
        </View>
      </View>

      <Text style={styles.label}>Address *</Text>
      <TextInput
        style={styles.input}
        value={addressLine}
        onChangeText={setAddressLine}
        placeholder="Street / Colony / Landmark"
        placeholderTextColor={colors.slate400}
      />

      <View style={styles.row2}>
        <View style={styles.col}>
          <Text style={styles.label}>City *</Text>
          <TextInput
            style={styles.input}
            value={city}
            onChangeText={setCity}
            placeholder="Hyderabad"
            placeholderTextColor={colors.slate400}
          />
        </View>
        <View style={styles.col}>
          <Text style={styles.label}>State</Text>
          <TextInput
            style={styles.input}
            value={state}
            onChangeText={setState}
            placeholder="Telangana"
            placeholderTextColor={colors.slate400}
          />
        </View>
      </View>

      <Text style={styles.label}>Description *</Text>
      <TextInput
        style={[styles.input, styles.textArea]}
        value={description}
        onChangeText={setDescription}
        placeholder="Describe key highlights, amenities, nearby landmarks..."
        placeholderTextColor={colors.slate400}
        multiline
      />

      <View style={styles.photoHeader}>
        <Text style={styles.label}>Photos ({imageUrls.length})</Text>
        <Pressable
          style={[styles.addPhotoBtn, uploading && styles.disabled]}
          onPress={() => void handlePickPhoto()}
          disabled={uploading}
        >
          <Text style={styles.addPhotoText}>
            {uploading ? "Uploading..." : "+ Pick Photo"}
          </Text>
        </Pressable>
      </View>

      {imageUrls.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.photoRow}
        >
          {imageUrls.map((url, idx) => {
            const uri = resolveMediaUrl(url);
            return (
              <View key={`${url}-${idx}`} style={styles.photoWrap}>
                {uri ? <Image source={{ uri }} style={styles.photo} /> : null}
                <Pressable
                  style={styles.removePhotoBtn}
                  onPress={() =>
                    setImageUrls((prev) => prev.filter((_, i) => i !== idx))
                  }
                >
                  <Text style={styles.removePhotoText}>×</Text>
                </Pressable>
              </View>
            );
          })}
        </ScrollView>
      ) : (
        <Text style={styles.photoHint}>
          No photos uploaded yet. You can add photos now or later.
        </Text>
      )}

      <Pressable
        style={[styles.submitBtn, submitting && styles.disabled]}
        onPress={() => void handleSave()}
        disabled={submitting || uploading}
      >
        {submitting ? (
          <ActivityIndicator color={colors.white} />
        ) : (
          <Text style={styles.submitText}>{submitLabel}</Text>
        )}
      </Pressable>

      {onDelete ? (
        <Pressable
          style={styles.deleteBtn}
          onPress={() => void onDelete()}
          disabled={submitting}
        >
          <Text style={styles.deleteText}>Delete Property</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F8FAFC" },
  content: { padding: 16, paddingBottom: 40 },
  errorBox: {
    backgroundColor: "#FEF2F2",
    borderColor: "#FECACA",
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 14,
  },
  errorText: { color: "#B91C1C", fontSize: 13 },
  label: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.slate900,
    marginBottom: 6,
    marginTop: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.slate900,
    backgroundColor: colors.white,
    marginBottom: 8,
  },
  stepperWrap: {
    flexDirection: "row",
    alignItems: "stretch",
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 10,
    backgroundColor: colors.white,
    marginBottom: 8,
    overflow: "hidden",
  },
  stepperInput: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 14,
    color: colors.slate900,
    minWidth: 0,
  },
  stepperBtns: {
    width: 28,
    borderLeftWidth: 1,
    borderLeftColor: colors.slate300,
    backgroundColor: "#F8FAFC",
  },
  stepperBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 20,
  },
  stepperBtnTop: {
    borderBottomWidth: 1,
    borderBottomColor: colors.slate300,
  },
  stepperBtnPressed: {
    backgroundColor: colors.emeraldSoft,
  },
  textArea: { minHeight: 90, textAlignVertical: "top" },
  chipRow: { gap: 8, paddingBottom: 10 },
  chip: {
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 7,
    backgroundColor: colors.white,
  },
  chipActive: { backgroundColor: colors.emeraldSoft, borderColor: colors.emerald },
  chipText: { fontSize: 11, fontWeight: "600", color: colors.slate600 },
  chipTextActive: { color: colors.emeraldText },
  row2: { flexDirection: "row", gap: 10 },
  row3: { flexDirection: "row", gap: 8 },
  col: { flex: 1 },
  photoHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 10,
    marginBottom: 6,
  },
  addPhotoBtn: {
    backgroundColor: colors.navy,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  addPhotoText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  photoRow: { gap: 10, paddingVertical: 6 },
  photoWrap: { position: "relative" },
  photo: { width: 92, height: 74, borderRadius: 10, backgroundColor: "#E2E8F0" },
  removePhotoBtn: {
    position: "absolute",
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#DC2626",
    alignItems: "center",
    justifyContent: "center",
  },
  removePhotoText: { color: colors.white, fontWeight: "800", fontSize: 14, lineHeight: 16 },
  photoHint: { fontSize: 12, color: colors.slate600, marginBottom: 10 },
  submitBtn: {
    marginTop: 18,
    backgroundColor: colors.emerald,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  disabled: { opacity: 0.6 },
  submitText: { color: colors.white, fontSize: 15, fontWeight: "700" },
  deleteBtn: {
    marginTop: 12,
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  deleteText: { color: "#B91C1C", fontSize: 14, fontWeight: "700" },
});
