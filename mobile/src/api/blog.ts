import { apiRequest } from "@/api/client";
import type { BlogDetail, BlogSummary } from "@/types";

export function fetchPublishedBlogs(params?: { q?: string; page?: number }) {
  const sp = new URLSearchParams();
  if (params?.q?.trim()) sp.set("q", params.q.trim());
  if (params?.page) sp.set("page", String(params.page));
  const qs = sp.toString();
  return apiRequest<{
    items: BlogSummary[];
    total: number;
    page: number;
    pageSize: number;
  }>(`/api/blog${qs ? `?${qs}` : ""}`, { auth: false });
}

export function fetchBlogBySlug(slug: string) {
  return apiRequest<BlogDetail>(`/api/blog/${encodeURIComponent(slug)}`, {
    auth: false,
  });
}
