"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { extractSectionHeadings } from "@/lib/blog/markdown";
import ManualBlogCreator from "./ManualBlogCreator";

interface BlogImage {
  url: string;
  alt?: string;
  caption?: string;
  source?: string;
  type?: "cover" | "inline";
  section?: string;
}

interface BlogImagePrompt {
  type: "cover" | "inline";
  section?: string;
  alt: string;
  prompt: string;
  fulfilledByUrl?: string;
}

interface AdminBlogItem {
  id: string;
  slug: string;
  title: string;
  seoTitle: string;
  metaDescription: string;
  excerpt: string | null;
  content: string;
  coverImageUrl: string | null;
  images: BlogImage[];
  imagePrompts: BlogImagePrompt[];
  tags: string[];
  keywords: string[];
  category: string;
  readingTimeMinutes: number;
  wordCount: number;
  status: "PENDING_REVIEW" | "APPROVED" | "SCHEDULED" | "PUBLISHED" | "REJECTED";
  sourceProject: { id: string; title: string; category: string } | null;
  sourceSocialJobId: string | null;
  approvedBy: { id: number; name: string; email: string } | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  scheduledFor: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface EligibleProjectItem {
  id: string;
  title: string;
  category: string;
  approvedAt: string | null;
  sceneCount: number;
  publishedPlatforms: string[];
}

interface DashboardPayload {
  posts: AdminBlogItem[];
  categories: string[];
  notifications: {
    pendingReviewCount: number;
    recentFailedLogs: {
      id: string;
      sourceProjectId: string | null;
      message: string | null;
      createdAt: string;
    }[];
  };
  recentLogs: {
    id: string;
    blogPostId: string | null;
    sourceProjectId: string | null;
    triggerType: string;
    status: string;
    attemptNumber: number;
    message: string | null;
    createdAt: string;
    completedAt: string | null;
  }[];
}

interface HistoryPayload {
  auditLogs: {
    id: string;
    action: string;
    summary: string;
    actorEmail: string | null;
    createdAt: string;
  }[];
  generationLogs: {
    id: string;
    triggerType: string;
    status: string;
    attemptNumber: number;
    message: string | null;
    createdAt: string;
  }[];
}

const STATUS_BADGES: Record<AdminBlogItem["status"], string> = {
  PENDING_REVIEW: "bg-amber-100 text-amber-800",
  APPROVED: "bg-blue-100 text-blue-800",
  SCHEDULED: "bg-purple-100 text-purple-800",
  PUBLISHED: "bg-emerald-100 text-emerald-800",
  REJECTED: "bg-red-100 text-red-800",
};

function formatLocalDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function BlogManagementClient({
  initialDashboard,
  initialEligibleProjects,
}: {
  initialDashboard: DashboardPayload;
  initialEligibleProjects: EligibleProjectItem[];
}) {
  const [dashboard, setDashboard] = useState<DashboardPayload>(initialDashboard);
  const [eligibleProjects, setEligibleProjects] = useState<EligibleProjectItem[]>(
    initialEligibleProjects
  );
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(
    initialDashboard.posts[0]?.id ?? null
  );
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );
  const [history, setHistory] = useState<HistoryPayload | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [scheduleInput, setScheduleInput] = useState(() =>
    formatLocalDateTimeInput(initialDashboard.posts[0]?.scheduledFor)
  );
  const [copiedPromptIdx, setCopiedPromptIdx] = useState<number | null>(null);
  const [uploadingPromptIdx, setUploadingPromptIdx] = useState<number | "extra" | null>(null);

  // Editable form fields synced when selecting an article
  const [draft, setDraft] = useState<{
    title: string;
    seoTitle: string;
    metaDescription: string;
    excerpt: string;
    slug: string;
    category: string;
    tagsText: string;
    keywordsText: string;
    content: string;
  } | null>(() => {
    const first = initialDashboard.posts[0];
    if (!first) return null;
    return {
      title: first.title,
      seoTitle: first.seoTitle,
      metaDescription: first.metaDescription,
      excerpt: first.excerpt || "",
      slug: first.slug,
      category: first.category,
      tagsText: first.tags.join(", "),
      keywordsText: first.keywords.join(", "),
      content: first.content,
    };
  });

  const filteredPosts = useMemo(() => {
    return dashboard.posts.filter((p) => {
      if (statusFilter !== "ALL" && p.status !== statusFilter) return false;
      if (
        categoryFilter !== "ALL" &&
        p.category.toLowerCase() !== categoryFilter.toLowerCase()
      ) {
        return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const match =
          p.title.toLowerCase().includes(q) ||
          p.seoTitle.toLowerCase().includes(q) ||
          p.metaDescription.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [dashboard.posts, statusFilter, categoryFilter, search]);

  const selectedPost = useMemo(
    () => dashboard.posts.find((p) => p.id === selectedId) ?? null,
    [dashboard.posts, selectedId]
  );

  function selectPost(post: AdminBlogItem) {
    setSelectedId(post.id);
    setDraft({
      title: post.title,
      seoTitle: post.seoTitle,
      metaDescription: post.metaDescription,
      excerpt: post.excerpt || "",
      slug: post.slug,
      category: post.category,
      tagsText: post.tags.join(", "),
      keywordsText: post.keywords.join(", "),
      content: post.content,
    });
    setRejectReason("");
    setScheduleInput(formatLocalDateTimeInput(post.scheduledFor));
    void loadHistory(post.id);
  }

  async function loadHistory(postId: string) {
    try {
      const res = await fetch(`/api/admin/blog/${postId}`, { cache: "no-store" });
      const json = await res.json();
      if (json.success && json.data?.history) {
        setHistory(json.data.history);
      }
    } catch {
      // non-fatal
    }
  }

  async function refreshAll(selectPostId?: string) {
    const [blogRes, eligRes] = await Promise.all([
      fetch("/api/admin/blog", { cache: "no-store" }),
      fetch("/api/admin/blog/eligible", { cache: "no-store" }),
    ]);
    const blogJson = await blogRes.json();
    const eligJson = await eligRes.json();
    if (blogJson.success && blogJson.data) {
      setDashboard(blogJson.data);
      const targetId = selectPostId ?? selectedId;
      const found = blogJson.data.posts.find(
        (p: AdminBlogItem) => p.id === targetId
      );
      if (found) selectPost(found);
    }
    if (eligJson.success && eligJson.data) {
      setEligibleProjects(eligJson.data.eligibleProjects);
    }
  }

  async function handleGenerate(projectId?: string, retryLogId?: string) {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/admin/blog/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, retryLogId }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || json.data?.message || "Generation failed");
      }
      setBanner({
        type: "ok",
        text: json.data?.message || "Article generated as PENDING_REVIEW.",
      });
      await refreshAll(json.data?.blogPostId);
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Generation failed",
      });
      await refreshAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit() {
    if (!selectedPost || !draft) return;
    setBusy(true);
    setBanner(null);
    try {
      const tags = draft.tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const keywords = draft.keywordsText
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);

      const res = await fetch(`/api/admin/blog/${selectedPost.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draft.title,
          seoTitle: draft.seoTitle,
          metaDescription: draft.metaDescription,
          excerpt: draft.excerpt,
          slug: draft.slug,
          category: draft.category,
          tags,
          keywords,
          content: draft.content,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to save changes");
      }
      setBanner({ type: "ok", text: "Article changes saved." });
      await refreshAll(selectedPost.id);
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to save changes",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleCopySavedPrompt(promptText: string, idx: number) {
    try {
      await navigator.clipboard.writeText(promptText);
      setCopiedPromptIdx(idx);
      setTimeout(() => setCopiedPromptIdx((curr) => (curr === idx ? null : curr)), 2000);
    } catch {
      setBanner({ type: "err", text: "Unable to copy prompt to clipboard." });
    }
  }

  async function handleSavedDraftImageUpload(
    file: File,
    promptIdx: number | "extra"
  ) {
    if (!selectedPost) return;
    setUploadingPromptIdx(promptIdx);
    setBanner(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const uploadRes = await fetch("/api/admin/blog/upload-image", {
        method: "POST",
        body: formData,
      });
      const uploadJson = await uploadRes.json();
      if (!uploadRes.ok || !uploadJson.success || !uploadJson.data?.url) {
        throw new Error(uploadJson.error || "Image upload failed");
      }
      const uploadedUrl = uploadJson.data.url as string;

      const nextPrompts = [...selectedPost.imagePrompts];
      const nextImages = [...selectedPost.images];
      let nextCoverUrl = selectedPost.coverImageUrl;

      if (promptIdx === "extra") {
        nextImages.push({
          url: uploadedUrl,
          alt: selectedPost.title,
          source: "manual_upload",
        });
        if (!nextCoverUrl) nextCoverUrl = uploadedUrl;
      } else if (nextPrompts[promptIdx]) {
        const promptItem = nextPrompts[promptIdx];
        nextPrompts[promptIdx] = { ...promptItem, fulfilledByUrl: uploadedUrl };
        const newImg: BlogImage = {
          url: uploadedUrl,
          alt: promptItem.alt || selectedPost.title,
          caption: promptItem.section || undefined,
          source: "manual_upload",
          type: promptItem.type,
          ...(promptItem.section ? { section: promptItem.section } : {}),
        };
        if (promptItem.type === "cover") {
          nextCoverUrl = uploadedUrl;
          nextImages.unshift(newImg);
        } else {
          nextImages.push(newImg);
        }
      }

      const patchRes = await fetch(`/api/admin/blog/${selectedPost.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: selectedPost.title,
          seoTitle: selectedPost.seoTitle,
          metaDescription: selectedPost.metaDescription,
          excerpt: selectedPost.excerpt || "",
          slug: selectedPost.slug,
          category: selectedPost.category,
          tags: selectedPost.tags,
          keywords: selectedPost.keywords,
          content: selectedPost.content,
          coverImageUrl: nextCoverUrl,
          images: nextImages,
          imagePrompts: nextPrompts,
        }),
      });
      const patchJson = await patchRes.json();
      if (!patchRes.ok || !patchJson.success) {
        throw new Error(patchJson.error || "Failed to attach uploaded image");
      }
      setBanner({ type: "ok", text: "Image uploaded and saved to draft." });
      await refreshAll(selectedPost.id);
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to upload image",
      });
    } finally {
      setUploadingPromptIdx(null);
    }
  }

  async function handleAssignImageSection(imageIdx: number, value: string) {
    if (!selectedPost) return;
    setBusy(true);
    setBanner(null);
    try {
      const nextImages = selectedPost.images.map((img, idx) => {
        if (idx !== imageIdx) return img;
        if (value === "__cover__") {
          return { ...img, type: "cover" as const, section: undefined };
        }
        if (!value) {
          return { ...img, type: "inline" as const, section: undefined };
        }
        return {
          ...img,
          type: "inline" as const,
          section: value,
          caption: img.caption || value,
        };
      });
      const targetUrl = selectedPost.images[imageIdx]?.url;
      const nextCoverUrl =
        value === "__cover__" && targetUrl
          ? targetUrl
          : selectedPost.coverImageUrl;

      const res = await fetch(`/api/admin/blog/${selectedPost.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: selectedPost.title,
          seoTitle: selectedPost.seoTitle,
          metaDescription: selectedPost.metaDescription,
          excerpt: selectedPost.excerpt || "",
          slug: selectedPost.slug,
          category: selectedPost.category,
          tags: selectedPost.tags,
          keywords: selectedPost.keywords,
          content: selectedPost.content,
          coverImageUrl: nextCoverUrl,
          images: nextImages,
          imagePrompts: selectedPost.imagePrompts,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to update image placement");
      }
      setBanner({ type: "ok", text: "Image section placement updated." });
      await refreshAll(selectedPost.id);
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to update image placement",
      });
    } finally {
      setBusy(false);
    }
  }

  async function runAction(
    path: string,
    method: "POST" | "DELETE",
    body?: Record<string, unknown>,
    successMsg?: string
  ) {
    if (!selectedPost) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/admin/blog/${selectedPost.id}${path}`, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Action failed");
      }
      setBanner({ type: "ok", text: successMsg || "Updated successfully." });
      await refreshAll(selectedPost.id);
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Action failed",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900">Blog Management</h1>
          <p className="mt-1 text-sm text-neutral-600">
            Review, edit, approve, schedule, and publish AI-generated articles from
            approved Video Studio content.
          </p>
        </div>

        <Link
          href="/blog"
          target="_blank"
          className="rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
        >
          View Public /blog ↗
        </Link>
      </div>

      {/* Admin Notifications */}
      {(dashboard.notifications.pendingReviewCount > 0 ||
        dashboard.notifications.recentFailedLogs.length > 0) && (
        <div className="grid gap-3 md:grid-cols-2">
          {dashboard.notifications.pendingReviewCount > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <strong>
                {dashboard.notifications.pendingReviewCount} article(s) awaiting
                admin review
              </strong>{" "}
              (status: PENDING_REVIEW). Approve before publishing.
            </div>
          )}
          {dashboard.notifications.recentFailedLogs.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
              <div className="flex items-center justify-between gap-2">
                <strong>
                  {dashboard.notifications.recentFailedLogs.length} recent
                  generation failure(s)
                </strong>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    handleGenerate(
                      undefined,
                      dashboard.notifications.recentFailedLogs[0].id
                    )
                  }
                  className="rounded-md bg-red-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50"
                >
                  Retry Latest
                </button>
              </div>
              <p className="mt-1 truncate text-xs">
                {dashboard.notifications.recentFailedLogs[0].message}
              </p>
            </div>
          )}
        </div>
      )}

      {banner && (
        <div
          className={`rounded-xl border p-3.5 text-sm ${
            banner.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Option A: Manual Blog Creation (ChatGPT JSON) */}
      <ManualBlogCreator
        onCreated={async (createdPostId, message) => {
          setBanner({ type: "ok", text: message });
          await refreshAll(createdPostId);
        }}
      />

      {/* Option B: AI Blog Generation (Video Studio + Gemini) */}
      <section className="rounded-xl border border-neutral-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-block rounded-full bg-neutral-100 px-2.5 py-0.5 text-[11px] font-semibold text-neutral-700">
              Option B &middot; Video Studio + Gemini
            </span>
            <h2 className="mt-1 text-sm font-semibold text-neutral-900">
              Eligible Video Studio Sources ({eligibleProjects.length})
            </h2>
            <p className="text-xs text-neutral-500">
              Approved VideoProjects with at least one PUBLISHED social post and no
              existing blog article.
            </p>
          </div>
          {eligibleProjects.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleGenerate(eligibleProjects[0].id)}
              className="rounded-lg bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
            >
              {busy ? "Working..." : "Generate Next Article"}
            </button>
          )}
        </div>

        {eligibleProjects.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {eligibleProjects.map((proj) => (
              <button
                key={proj.id}
                type="button"
                disabled={busy}
                onClick={() => handleGenerate(proj.id)}
                className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-left text-xs hover:border-neutral-400 disabled:opacity-50"
              >
                <span className="font-medium text-neutral-900">{proj.title}</span>{" "}
                <span className="text-neutral-500">
                  ({proj.publishedPlatforms.join(", ")})
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search title or SEO description..."
          className="w-64 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
        >
          <option value="ALL">All Statuses</option>
          <option value="PENDING_REVIEW">Pending Review</option>
          <option value="APPROVED">Approved</option>
          <option value="SCHEDULED">Scheduled</option>
          <option value="PUBLISHED">Published</option>
          <option value="REJECTED">Rejected</option>
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
        >
          <option value="ALL">All Categories</option>
          {dashboard.categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {/* Main Split View: Articles List + Selected Workspace */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-5">
          {filteredPosts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-neutral-300 bg-neutral-50 p-8 text-center text-sm text-neutral-500">
              No blog articles match the current filters.
            </div>
          ) : (
            filteredPosts.map((post) => {
              const active = post.id === selectedId;
              return (
                <button
                  key={post.id}
                  type="button"
                  onClick={() => selectPost(post)}
                  className={`w-full rounded-xl border p-4 text-left transition ${
                    active
                      ? "border-neutral-900 bg-neutral-50"
                      : "border-neutral-200 bg-white hover:border-neutral-300"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_BADGES[post.status]}`}
                    >
                      {post.status}
                    </span>
                    <span className="text-xs text-neutral-500">
                      {new Date(post.createdAt).toLocaleDateString("en-IN")}
                    </span>
                  </div>
                  <p className="mt-2 font-semibold text-neutral-900">
                    {post.title}
                  </p>
                  <p className="mt-1 text-xs text-neutral-500">
                    {post.category} &middot; {post.wordCount} words &middot;{" "}
                    {post.readingTimeMinutes} min read
                  </p>
                  {post.sourceProject && (
                    <p className="mt-1 truncate text-xs text-neutral-500">
                      Source: {post.sourceProject.title}
                    </p>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          {!selectedPost || !draft ? (
            <div className="rounded-xl border border-dashed border-neutral-300 bg-neutral-50 p-10 text-center text-sm text-neutral-500">
              Select an article to preview, edit, approve, schedule, or publish.
            </div>
          ) : (
            <div className="space-y-5 rounded-xl border border-neutral-200 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-4">
                <div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGES[selectedPost.status]}`}
                  >
                    {selectedPost.status}
                  </span>
                  <h2 className="mt-2 text-lg font-bold text-neutral-900">
                    {selectedPost.title}
                  </h2>
                  <p className="text-xs text-neutral-500">
                    Slug: /blog/{selectedPost.slug}
                  </p>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setMode("preview")}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      mode === "preview"
                        ? "bg-neutral-900 text-white"
                        : "border border-neutral-300 text-neutral-700"
                    }`}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("edit")}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      mode === "edit"
                        ? "bg-neutral-900 text-white"
                        : "border border-neutral-300 text-neutral-700"
                    }`}
                  >
                    Edit Article
                  </button>
                </div>
              </div>

              {/* Editorial & Publishing Controls */}
              <div className="space-y-3 rounded-xl border border-neutral-200 bg-neutral-50 p-4">
                <div className="flex flex-wrap gap-2">
                  {(selectedPost.status === "PENDING_REVIEW" ||
                    selectedPost.status === "REJECTED") && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            "/approve",
                            "POST",
                            undefined,
                            "Article approved."
                          )
                        }
                        className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        Approve
                      </button>
                    )}

                  {(selectedPost.status === "APPROVED" ||
                    selectedPost.status === "SCHEDULED") && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          "/publish",
                          "POST",
                          undefined,
                          "Article published to /blog."
                        )
                      }
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      Publish Now
                    </button>
                  )}

                  {selectedPost.status !== "PUBLISHED" &&
                    selectedPost.sourceProject && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            "/regenerate",
                            "POST",
                            undefined,
                            "Article regenerated as PENDING_REVIEW."
                          )
                        }
                        className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-100 disabled:opacity-50"
                      >
                        Regenerate
                      </button>
                    )}

                  {selectedPost.status === "PUBLISHED" && (
                    <Link
                      href={`/blog/${selectedPost.slug}`}
                      target="_blank"
                      className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                    >
                      Open Live Article ↗
                    </Link>
                  )}
                </div>

                {/* Scheduling (APPROVED or SCHEDULED) */}
                {(selectedPost.status === "APPROVED" ||
                  selectedPost.status === "SCHEDULED") && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-neutral-200 pt-3">
                    <input
                      type="datetime-local"
                      value={scheduleInput}
                      onChange={(e) => setScheduleInput(e.target.value)}
                      className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy || !scheduleInput}
                      onClick={() =>
                        runAction(
                          "/schedule",
                          "POST",
                          { scheduledFor: new Date(scheduleInput).toISOString() },
                          "Publication scheduled."
                        )
                      }
                      className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-700 disabled:opacity-50"
                    >
                      {selectedPost.status === "SCHEDULED"
                        ? "Reschedule"
                        : "Schedule Publish"}
                    </button>
                    {selectedPost.status === "SCHEDULED" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            "/schedule",
                            "DELETE",
                            undefined,
                            "Scheduled publication cancelled."
                          )
                        }
                        className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
                      >
                        Cancel Schedule
                      </button>
                    )}
                  </div>
                )}

                {/* Rejection */}
                {selectedPost.status !== "PUBLISHED" && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-neutral-200 pt-3">
                    <input
                      type="text"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Rejection reason (required to reject)..."
                      className="flex-1 rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy || rejectReason.trim().length < 5}
                      onClick={() =>
                        runAction(
                          "/reject",
                          "POST",
                          { reason: rejectReason.trim() },
                          "Article rejected."
                        )
                      }
                      className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      Reject
                    </button>
                  </div>
                )}

                {selectedPost.rejectionReason && (
                  <p className="text-xs text-red-700">
                    <strong>Rejection reason:</strong>{" "}
                    {selectedPost.rejectionReason}
                  </p>
                )}
              </div>

              {mode === "preview" ? (
                <div className="space-y-4">
                  {selectedPost.images.length > 0 && (() => {
                    const headings = extractSectionHeadings(selectedPost.content);
                    return (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {selectedPost.images.map((img, i) => {
                          const isCover = selectedPost.coverImageUrl === img.url;
                          const selectVal = isCover
                            ? "__cover__"
                            : img.section || "";
                          return (
                            <figure
                              key={`${img.url}-${i}`}
                              className="overflow-hidden rounded-lg border border-neutral-200 bg-white"
                            >
                              <img
                                src={img.url}
                                alt={img.alt || selectedPost.title}
                                className="h-36 w-full object-cover"
                              />
                              <figcaption className="space-y-1.5 px-2.5 py-2 text-[11px] text-neutral-500">
                                <div className="truncate">
                                  {img.source || "image"}{" "}
                                  {img.caption ? `· ${img.caption}` : ""}
                                </div>
                                <select
                                  value={selectVal}
                                  disabled={busy}
                                  onChange={(e) =>
                                    void handleAssignImageSection(i, e.target.value)
                                  }
                                  className="w-full rounded border border-neutral-300 bg-neutral-50 px-2 py-1 text-[11px] text-neutral-700"
                                >
                                  <option value="">
                                    Placement: Visual Highlights (Bottom)
                                  </option>
                                  <option value="__cover__">
                                    Placement: Cover Image (Top)
                                  </option>
                                  {headings.map((h) => (
                                    <option key={h} value={h}>
                                      Section: {h}
                                    </option>
                                  ))}
                                </select>
                              </figcaption>
                            </figure>
                          );
                        })}
                      </div>
                    );
                  })()}

                  {/* Saved Image Prompts (copy prompt & upload image into draft later) */}
                  <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-neutral-800">
                        Image Prompts &amp; Draft Uploads ({selectedPost.imagePrompts.length})
                      </p>
                      <label className="cursor-pointer rounded border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100">
                        {uploadingPromptIdx === "extra" ? "Uploading..." : "+ Upload Extra Image"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          className="hidden"
                          disabled={uploadingPromptIdx !== null}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleSavedDraftImageUpload(f, "extra");
                          }}
                        />
                      </label>
                    </div>
                    {selectedPost.imagePrompts.length === 0 ? (
                      <p className="text-xs text-neutral-500">
                        No saved image prompts. You can still upload extra images above.
                      </p>
                    ) : (
                      selectedPost.imagePrompts.map((p, idx) => (
                        <div
                          key={idx}
                          className="rounded border border-neutral-200 bg-white p-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold uppercase text-neutral-700">
                              {p.type} {p.section ? `· ${p.section}` : ""}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleCopySavedPrompt(p.prompt, idx)}
                                className="rounded border border-neutral-300 bg-neutral-50 px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100"
                              >
                                {copiedPromptIdx === idx ? "Copied!" : "Copy Prompt"}
                              </button>
                              <label className="cursor-pointer rounded border border-neutral-300 px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100">
                                {uploadingPromptIdx === idx
                                  ? "Uploading..."
                                  : p.fulfilledByUrl
                                    ? "Replace Image"
                                    : "Upload Image"}
                                <input
                                  type="file"
                                  accept="image/png,image/jpeg,image/webp,image/gif"
                                  className="hidden"
                                  disabled={uploadingPromptIdx !== null}
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f) void handleSavedDraftImageUpload(f, idx);
                                  }}
                                />
                              </label>
                            </div>
                          </div>
                          <p className="mt-1 text-neutral-600">Alt: {p.alt}</p>
                          <p className="mt-1 text-neutral-500">{p.prompt}</p>
                          {p.fulfilledByUrl && (
                            <p className="mt-1 text-emerald-700">
                              Uploaded: {p.fulfilledByUrl}
                            </p>
                          )}
                        </div>
                      ))
                    )}
                  </div>

                  <div className="rounded-lg border border-neutral-200 p-4">
                    <p className="text-xs text-neutral-500">
                      <strong>SEO Title:</strong> {selectedPost.seoTitle}
                    </p>
                    <p className="mt-1 text-xs text-neutral-500">
                      <strong>Meta Description:</strong>{" "}
                      {selectedPost.metaDescription}
                    </p>
                    <p className="mt-1 text-xs text-neutral-500">
                      <strong>Tags:</strong> {selectedPost.tags.join(", ") || "None"}
                    </p>
                  </div>

                  <div className="whitespace-pre-wrap rounded-lg border border-neutral-200 bg-neutral-50 p-4 text-sm leading-6 text-neutral-800">
                    {selectedPost.content}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="text-xs font-semibold text-neutral-700">
                      Title
                    </label>
                    <input
                      type="text"
                      value={draft.title}
                      onChange={(e) =>
                        setDraft({ ...draft, title: e.target.value })
                      }
                      className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="text-xs font-semibold text-neutral-700">
                        SEO Title
                      </label>
                      <input
                        type="text"
                        value={draft.seoTitle}
                        onChange={(e) =>
                          setDraft({ ...draft, seoTitle: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-neutral-700">
                        Slug
                      </label>
                      <input
                        type="text"
                        value={draft.slug}
                        onChange={(e) =>
                          setDraft({ ...draft, slug: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-neutral-700">
                      Meta Description
                    </label>
                    <textarea
                      rows={2}
                      value={draft.metaDescription}
                      onChange={(e) =>
                        setDraft({ ...draft, metaDescription: e.target.value })
                      }
                      className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-neutral-700">
                      Excerpt
                    </label>
                    <textarea
                      rows={2}
                      value={draft.excerpt}
                      onChange={(e) =>
                        setDraft({ ...draft, excerpt: e.target.value })
                      }
                      className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="text-xs font-semibold text-neutral-700">
                        Category
                      </label>
                      <input
                        type="text"
                        value={draft.category}
                        onChange={(e) =>
                          setDraft({ ...draft, category: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-neutral-700">
                        Tags (comma-separated)
                      </label>
                      <input
                        type="text"
                        value={draft.tagsText}
                        onChange={(e) =>
                          setDraft({ ...draft, tagsText: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-neutral-700">
                        Keywords (comma-separated)
                      </label>
                      <input
                        type="text"
                        value={draft.keywordsText}
                        onChange={(e) =>
                          setDraft({ ...draft, keywordsText: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-neutral-700">
                      Article Content (Markdown)
                    </label>
                    <textarea
                      rows={14}
                      value={draft.content}
                      onChange={(e) =>
                        setDraft({ ...draft, content: e.target.value })
                      }
                      className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono text-xs leading-5"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSaveEdit}
                    className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
                  >
                    {busy ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              )}

              {/* Activity History */}
              {history && (history.auditLogs.length > 0 || history.generationLogs.length > 0) && (
                <div className="border-t border-neutral-200 pt-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                    Activity &amp; Generation History
                  </h3>
                  <ul className="mt-2 space-y-1.5 text-xs text-neutral-600">
                    {history.auditLogs.map((a) => (
                      <li key={a.id}>
                        <span className="font-semibold text-neutral-800">
                          {a.action}
                        </span>{" "}
                        — {a.summary} ({a.actorEmail || "system"},{" "}
                        {new Date(a.createdAt).toLocaleString("en-IN")})
                      </li>
                    ))}
                    {history.generationLogs.map((g) => (
                      <li key={g.id}>
                        <span className="font-semibold text-neutral-800">
                          GEN_{g.status}
                        </span>{" "}
                        [{g.triggerType} #{g.attemptNumber}] — {g.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
