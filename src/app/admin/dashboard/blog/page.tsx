import { requireRole } from "@/lib/session";
import { listAdminBlogDashboard } from "@/lib/blog/admin";
import { findEligibleBlogSourceProjects } from "@/lib/blog/sources";
import BlogManagementClient from "./BlogManagementClient";

export const metadata = {
  title: "Blog Management | REBX Admin",
  description: "Review, edit, approve, schedule, and publish AI-generated REBX blog articles",
};

export const dynamic = "force-dynamic";

export default async function AdminBlogManagementPage() {
  await requireRole("ADMIN");

  const [dashboard, eligible] = await Promise.all([
    listAdminBlogDashboard(),
    findEligibleBlogSourceProjects(20),
  ]);

  const initialEligible = eligible.map((p) => ({
    id: p.id,
    title: p.title,
    category: p.category,
    approvedAt: p.approvedAt?.toISOString() ?? null,
    sceneCount: p.scenes.length,
    publishedPlatforms: p.socialPublishJobs.map((j) => j.historicalPlatform),
  }));

  return (
    <BlogManagementClient
      initialDashboard={dashboard}
      initialEligibleProjects={initialEligible}
    />
  );
}
