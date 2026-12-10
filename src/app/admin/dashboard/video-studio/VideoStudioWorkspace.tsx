"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { SafeSocialMediaAccount } from "@/lib/data/social-accounts-types";
import ProjectDashboardClient, { type ProjectRow } from "./ProjectDashboardClient";
import { SocialAccountsClient } from "../social-accounts/SocialAccountsClient";
import { PublishingWorkspaceTab } from "./PublishingWorkspaceTab";
import { PublishingHistoryTab, type SafeSocialPublishHistoryItem } from "./PublishingHistoryTab";

interface VideoStudioWorkspaceProps {
  initialTab?: string;
  counts: {
    total: number;
    draft: number;
    processing: number;
    completed: number;
    failed: number;
  };
  projects: ProjectRow[];
  currentStatus: string;
  currentSort: "updated" | "created";
  searchQuery: string;
  accounts: SafeSocialMediaAccount[];
  publishJobs: SafeSocialPublishHistoryItem[];
  totalPublishJobs: number;
  currentAdmin: {
    id: number;
    name: string | null;
    email?: string | null;
  };
}

export default function VideoStudioWorkspace({
  initialTab = "projects",
  counts,
  projects,
  currentStatus,
  currentSort,
  searchQuery,
  accounts,
  publishJobs,
  totalPublishJobs,
  currentAdmin,
}: VideoStudioWorkspaceProps) {
  const searchParams = useSearchParams();
  const rawTab = searchParams.get("tab") || initialTab;

  // Normalize tab identifier
  const activeTab: "projects" | "accounts" | "publishing" | "history" =
    rawTab === "accounts" || rawTab === "social-accounts"
      ? "accounts"
      : rawTab === "publishing"
      ? "publishing"
      : rawTab === "history" || rawTab === "publishing-history"
      ? "history"
      : "projects";

  const tabs = [
    {
      id: "projects",
      label: "Video Projects",
      href: "/admin/dashboard/video-studio?tab=projects",
      icon: (
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z"
          />
        </svg>
      ),
    },
    {
      id: "accounts",
      label: "Social Accounts",
      href: "/admin/dashboard/video-studio?tab=accounts",
      icon: (
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
          />
        </svg>
      ),
    },
    {
      id: "publishing",
      label: "Publishing",
      href: "/admin/dashboard/video-studio?tab=publishing",
      icon: (
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"
          />
        </svg>
      ),
    },
    {
      id: "history",
      label: "Publishing History",
      href: "/admin/dashboard/video-studio?tab=history",
      icon: (
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
          />
        </svg>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      {/* Top Workspace Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-neutral-900">
              AI Video Studio
            </h1>
            <span className="inline-flex items-center rounded-md bg-neutral-900 px-2.5 py-0.5 text-xs font-semibold text-white">
              Studio Workspace
            </span>
          </div>
          <p className="mt-1 text-sm text-neutral-500">
            Unified workspace for AI video generation, official social channel connections, and automated multi-platform publishing.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/admin/dashboard/video-studio/new"
            className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white shadow-xs hover:bg-neutral-800 transition"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Create New Project
          </Link>
        </div>
      </div>

      {/* Internal Top Navigation Tabs */}
      <div className="border-b border-neutral-200 bg-white rounded-t-xl px-2 pt-1 shadow-2xs">
        <nav className="-mb-px flex space-x-2 sm:space-x-6 overflow-x-auto" aria-label="Studio Tabs">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <Link
                key={tab.id}
                href={tab.href}
                scroll={false}
                className={`group inline-flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition whitespace-nowrap ${
                  isActive
                    ? "border-neutral-900 text-neutral-900 font-semibold"
                    : "border-transparent text-neutral-500 hover:border-neutral-300 hover:text-neutral-700"
                }`}
                aria-current={isActive ? "page" : undefined}
              >
                <span
                  className={
                    isActive
                      ? "text-neutral-900"
                      : "text-neutral-400 group-hover:text-neutral-600"
                  }
                >
                  {tab.icon}
                </span>
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Tab Panels */}
      <div className="min-h-[500px]">
        {activeTab === "projects" && (
          <ProjectDashboardClient
            counts={counts}
            projects={projects}
            currentStatus={currentStatus}
            currentSort={currentSort}
            searchQuery={searchQuery}
            hideHeader={true}
          />
        )}

        {activeTab === "accounts" && (
          <SocialAccountsClient
            initialAccounts={accounts}
            currentAdminId={currentAdmin.id}
            currentAdminName={currentAdmin.name}
            currentAdminEmail={currentAdmin.email}
            redirectBaseUrl="/admin/dashboard/video-studio?tab=accounts"
          />
        )}

        {activeTab === "publishing" && (
          <PublishingWorkspaceTab
            projects={projects}
            accounts={accounts}
            currentAdminId={currentAdmin.id}
          />
        )}

        {activeTab === "history" && (
          <PublishingHistoryTab
            jobs={publishJobs}
            total={totalPublishJobs}
            currentAdminId={currentAdmin.id}
          />
        )}
      </div>
    </div>
  );
}
