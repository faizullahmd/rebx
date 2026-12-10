import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Social Accounts | REBX Admin",
  description: "Manage official REBX social media accounts and OAuth connections",
};

/**
 * Backward compatibility redirect:
 * Routes all traffic from /admin/dashboard/social-accounts to the integrated
 * Social Accounts tab inside AI Video Studio (/admin/dashboard/video-studio?tab=accounts),
 * preserving all OAuth callback query parameters and state keys.
 */
export default async function AdminSocialAccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(sp)) {
    if (key === "tab") continue;
    if (typeof val === "string") {
      params.set(key, val);
    } else if (Array.isArray(val)) {
      val.forEach((v) => params.append(key, v));
    }
  }
  const queryStr = params.toString();
  redirect(`/admin/dashboard/video-studio?tab=accounts${queryStr ? `&${queryStr}` : ""}`);
}
