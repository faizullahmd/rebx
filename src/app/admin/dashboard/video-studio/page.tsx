import { requireRole } from "@/lib/session";
import { getProjectsDashboard } from "@/lib/data/video-studio";
import { listSocialMediaAccounts } from "@/lib/data/social-accounts";
import { listSocialPublishJobs, getLastAttemptErrors } from "@/lib/data/social-publishing";
import VideoStudioWorkspace from "./VideoStudioWorkspace";
import type { SafeSocialPublishHistoryItem } from "./PublishingHistoryTab";

export const metadata = {
  title: "AI Video Studio | REBX Admin",
  description: "AI video generation, social channels, and multi-platform publishing",
};

export default async function VideoStudioPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
    status?: string;
    sort?: string;
    q?: string;
    [key: string]: string | string[] | undefined;
  }>;
}) {
  const admin = await requireRole("ADMIN");
  const sp = await searchParams;

  const rawTab = typeof sp.tab === "string" ? sp.tab : "projects";
  const status = typeof sp.status === "string" ? sp.status : "ALL";
  const sort = sp.sort === "created" ? "created" : "updated";
  const q = typeof sp.q === "string" ? sp.q : "";

  // Concurrently load video projects dashboard and connected brand social accounts
  const [dashboardData, accounts, publishJobsResult] = await Promise.all([
    getProjectsDashboard({
      status,
      sort,
      q,
    }),
    listSocialMediaAccounts(admin.id),
    listSocialPublishJobs({ take: 100 }).catch((err) => {
      console.warn("Failed to load publish jobs:", err?.message || err);
      return { jobs: [], total: 0 };
    }),
  ]);

  // For FAILED jobs, surface the most recent attempt's error so admins can judge whether a retry is worthwhile.
  const failedJobIds = publishJobsResult.jobs.filter((j) => j.status === "FAILED").map((j) => j.id);
  const lastErrors = await getLastAttemptErrors(failedJobIds).catch(() => new Map<string, string>());

  // Sanitize publishing job history items: strip worker leases, locks, internal hashes, and encrypted data
  const sanitizedPublishJobs: SafeSocialPublishHistoryItem[] = publishJobsResult.jobs.map((job) => ({
    id: job.id,
    projectId: job.projectId,
    historicalPlatform: job.historicalPlatform,
    historicalProjectTitle: job.historicalProjectTitle,
    status: job.status,
    currentAttemptNumber: job.currentAttemptNumber,
    maxRetries: job.maxRetries,
    publishedUrl: job.publishedUrl,
    platformPostId: job.platformPostId,
    lastError: lastErrors.get(job.id) ?? null,
    createdAt: job.createdAt,
  }));

  return (
    <VideoStudioWorkspace
      initialTab={rawTab}
      counts={dashboardData.counts}
      projects={dashboardData.projects}
      currentStatus={status}
      currentSort={sort}
      searchQuery={q}
      accounts={accounts}
      publishJobs={sanitizedPublishJobs}
      totalPublishJobs={publishJobsResult.total}
      currentAdmin={{
        id: admin.id,
        name: admin.name,
        email: admin.email,
      }}
    />
  );
}
