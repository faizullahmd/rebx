import { useRouter } from "expo-router";
import PropertyForm from "@/components/PropertyForm";
import { createMyListing } from "@/api/myListings";

export default function CreateListingScreen() {
  const router = useRouter();

  return (
    <PropertyForm
      submitLabel="Save Property"
      onSubmit={async (payload) => {
        await createMyListing(payload);
        router.back();
      }}
    />
  );
}
