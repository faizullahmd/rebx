import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import PropertyForm from "@/components/PropertyForm";
import {
  deleteMyListing,
  fetchMyListingById,
  updateMyListing,
} from "@/api/myListings";
import type { MyListingDetail } from "@/types";
import { colors } from "@/theme/colors";

export default function EditListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [listing, setListing] = useState<MyListingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await fetchMyListingById(id);
        setListing(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load property.");
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.emerald} />
      </View>
    );
  }

  if (error || !listing) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{error || "Property not found."}</Text>
      </View>
    );
  }

  return (
    <PropertyForm
      submitLabel="Update Property"
      initialValues={{
        title: listing.title,
        description: listing.description,
        price: listing.price,
        addressLine: listing.addressLine,
        city: listing.city,
        state: listing.state || "",
        bedrooms: listing.bedrooms,
        bathrooms: listing.bathrooms,
        areaSqFt: listing.areaSqFt,
        status: listing.status,
        transactionType: listing.transactionType,
        propertyCategory: listing.propertyCategory || "RESIDENTIAL",
        propertyType: listing.propertyType || "APARTMENT",
        imageUrls: listing.images.map((i) => i.url),
      }}
      onSubmit={async (payload) => {
        await updateMyListing(listing.id, payload);
        router.back();
      }}
      onDelete={async () => {
        Alert.alert(
          "Delete Property",
          `Are you sure you want to delete "${listing.title}"?`,
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Delete",
              style: "destructive",
              onPress: () => {
                void (async () => {
                  await deleteMyListing(listing.id);
                  router.back();
                })();
              },
            },
          ]
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  error: { color: "#B91C1C" },
});
