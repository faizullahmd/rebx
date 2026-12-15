"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { SocialPublishJobStatus, SocialPlatform } from "@prisma/client";
import { cancelPublishJobAction, retryPublishJobAction } from "@/lib/actions/social-publishing";

export interface SafeSocialPublishHistoryItem {
  id: string;
  projectId: string | null;
  historicalPlatform: SocialPlatform;
  historicalProjectTitle: string;
  status: SocialPublishJobStatus;
  currentAttemptNumber: number;
  maxRetries: number;
  publishedUrl: string | null;
  platformPostId: string | null;
  /** Error message from the most recent failed attempt (FAILED jobs only). */
  lastError?: string | null;
  createdAt: Date | string;
}

interface PublishingHistoryTabProps {
  jobs: SafeSocialPublishHistoryItem[];
  total: number;
  currentAdminId: number;
}

export function PublishingHistoryTab({
  jobs,
  total,
  currentAdminId,
}: PublishingHistoryTabProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"cancel" | "retry" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const runJobAction = (
    job: SafeSocialPublishHistoryItem,
    kind: "cancel" | "retry",
    action: (input: { jobId: string }) => Promise<{ success: boolean; error?: string }>,
    fallbackError: string
  ) => {
    setActionError(null);
    setBusyId(job.id);
    setBusyAction(kind);
    startTransition(async () => {
      const result = await action({ jobId: job.id });
      if (!result.success) {
        setActionError(result.error || fallbackError);
      }
      setBusyId(null);
      setBusyAction(null);
      router.refresh();
    });
  };

  const handleCancel = (job: SafeSocialPublishHistoryItem) => {
    const label = job.historicalProjectTitle || `job ${job.id.slice(0, 8)}`;
    if (
      !window.confirm(
        `Cancel the ${job.historicalPlatform} post for "${label}"? It will not be published.`
      )
    ) {
      return;
    }

    runJobAction(job, "cancel", cancelPublishJobAction, "Failed to cancel the publishing job.");
  };

  const handleRetry = (job: SafeSocialPublishHistoryItem) => {
    const label = job.historicalProjectTitle || `job ${job.id.slice(0, 8)}`;
    if (
      !window.confirm(
        `Retry the ${job.historicalPlatform} post for "${label}"? It will be queued and published again.`
      )
    ) {
      return;
    }

    runJobAction(job, "retry", retryPublishJobAction, "Failed to retry the publishing job.");
  };

  const getPlatformBadge = (platform: string) => {
    switch (platform) {
      case "INSTAGRAM":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-gradient-to-r from-amber-500/10 via-rose-500/10 to-purple-600/10 px-2 py-0.5 text-xs font-semibold text-purple-900 border border-purple-200">
            <span className="h-2 w-2 rounded-full bg-rose-500" />
            Instagram
          </span>
        );
      case "FACEBOOK":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-900 border border-blue-200">
            <span className="h-2 w-2 rounded-full bg-blue-600" />
            Facebook
          </span>
        );
      case "YOUTUBE":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-900 border border-red-200">
            <span className="h-2 w-2 rounded-full bg-red-600" />
            YouTube
          </span>
        );
      case "X":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-900 border border-neutral-300">
            <span className="h-2 w-2 rounded-full bg-black" />
            X (Twitter)
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center rounded-md bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
            {platform}
          </span>
        );
    }
  };

  const getStatusBadge = (status: SocialPublishJobStatus | string) => {
    switch (status) {
      case "PENDING":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs font-semibold text-neutral-700 border border-neutral-200">
            <span className="h-1.5 w-1.5 rounded-full bg-neutral-500" />
            Pending
          </span>
        );
      case "CLAIMED":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 border border-blue-200">
            <span className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-pulse" />
            Claimed
          </span>
        );
      case "PROCESSING":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 border border-indigo-200">
            <span className="h-1.5 w-1.5 rounded-full bg-indigo-600 animate-pulse" />
            Processing
          </span>
        );
      case "PUBLISHED":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 border border-emerald-200">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
            Published ✓
          </span>
        );
      case "FAILED":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 border border-rose-200">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-600" />
            Failed
          </span>
        );
      case "CANCELLED":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs font-medium text-neutral-600 border border-neutral-200">
            <span className="h-1.5 w-1.5 rounded-full bg-neutral-400" />
            Cancelled
          </span>
        );
      case "UNKNOWN_OUTCOME":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-purple-50 px-2.5 py-0.5 text-xs font-semibold text-purple-700 border border-purple-200">
            <span className="h-1.5 w-1.5 rounded-full bg-purple-600" />
            Ambiguous (Review Required)
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs font-medium text-neutral-600 border border-neutral-200">
            {status}
          </span>
        );
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Banner */}
      <div className="rounded-xl border border-neutral-200 bg-white px-4 py-3 sm:px-5 sm:py-3.5 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-neutral-900">
              Publishing History & Delivery Audit
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500 max-w-3xl leading-relaxed">
              Audit all background publishing jobs across official REBX social channels. View verified canonical post URLs, delivery timestamps, worker attempt counts, and recovery state.
            </p>
          </div>
          <div className="shrink-0">
            <Link
              href="/admin/dashboard/video-studio?tab=publishing"
              className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white shadow-xs hover:bg-neutral-800 transition"
            >
              <span>+ New Publishing Dispatch</span>
            </Link>
          </div>
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700"
        >
          {actionError}
        </div>
      )}

      {/* History Jobs List */}
      {jobs.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-8 text-center shadow-xs">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-neutral-100 text-neutral-400">
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <h3 className="mt-3 text-sm font-semibold text-neutral-900">No Publishing History Recorded</h3>
          <p className="mt-1 text-xs text-neutral-500 max-w-sm mx-auto">
            Automated publishing jobs dispatched from the Publishing tab or Video Studio project workspace will appear here with live delivery status and verified post links.
          </p>
          <div className="mt-4 flex justify-center gap-3">
            <Link
              href="/admin/dashboard/video-studio?tab=publishing"
              className="rounded-lg bg-neutral-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 transition"
            >
              Go to Publishing Workspace
            </Link>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-neutral-200 bg-white shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-neutral-200 bg-neutral-50/80 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                <tr>
                  <th scope="col" className="px-4 py-2.5">Platform</th>
                  <th scope="col" className="px-4 py-2.5">Project / Job</th>
                  <th scope="col" className="px-4 py-2.5">Status</th>
                  <th scope="col" className="px-4 py-2.5">Attempts</th>
                  <th scope="col" className="px-4 py-2.5">Verified Link</th>
                  <th scope="col" className="px-4 py-2.5 text-right">Date</th>
                  <th scope="col" className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 font-normal">
                {jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-neutral-50/60 transition">
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {getPlatformBadge(job.historicalPlatform)}
                    </td>
                    <td className="px-4 py-2.5 min-w-[200px]">
                      <p className="font-semibold text-neutral-900 truncate">
                        {job.historicalProjectTitle ||
                          (job.projectId
                            ? `Project ${job.projectId.slice(0, 8)}`
                            : `Job ${job.id.slice(0, 8)}`)}
                      </p>
                      <p className="text-[11px] text-neutral-500 font-mono mt-0.5 truncate">
                        ID: {job.id}
                      </p>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {getStatusBadge(job.status)}
                      {job.status === "FAILED" && job.lastError && (
                        <p
                          className="mt-1 max-w-[260px] truncate text-[11px] text-rose-600"
                          title={job.lastError}
                        >
                          {job.lastError}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap font-mono text-neutral-600">
                      {job.currentAttemptNumber} of {job.maxRetries}
                    </td>
                    <td className="px-4 py-2.5">
                      {job.publishedUrl ? (
                        <a
                          href={job.publishedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-blue-600 hover:text-blue-800 hover:underline"
                        >
                          <span>View Post</span>
                          <span className="text-[11px]">↗</span>
                        </a>
                      ) : job.platformPostId ? (
                        <span className="font-mono text-neutral-600 truncate max-w-[150px] block">
                          {job.platformPostId}
                        </span>
                      ) : (
                        <span className="text-neutral-400 italic">Pending</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap text-neutral-500" suppressHydrationWarning>
                      {new Date(job.createdAt).toLocaleDateString()}{" "}
                      <span className="text-neutral-400" suppressHydrationWarning>
                        {new Date(job.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {job.status === "PENDING" ? (
                        <button
                          type="button"
                          onClick={() => handleCancel(job)}
                          disabled={isPending}
                          className="rounded-md border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {busyId === job.id && busyAction === "cancel" ? "Cancelling…" : "Cancel"}
                        </button>
                      ) : job.status === "FAILED" ? (
                        <button
                          type="button"
                          onClick={() => handleRetry(job)}
                          disabled={isPending}
                          className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-neutral-800 transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {busyId === job.id && busyAction === "retry" ? "Retrying…" : "Retry"}
                        </button>
                      ) : (
                        <span className="text-neutral-300">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
