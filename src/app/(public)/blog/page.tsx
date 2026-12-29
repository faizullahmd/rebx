import type { Metadata } from "next";
import Link from "next/link";
import { getPublishedBlogPosts } from "@/lib/data/blog";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "REBX Blog — Real Estate Insights, Market Guides & Broker Education",
  description:
    "Educational real estate guides, market insights, and broker best practices curated by REBX.",
  alternates: {
    canonical: "https://rebx.app/blog",
  },
  openGraph: {
    title: "REBX Blog — Real Estate Insights & Guides",
    description:
      "Educational real estate guides, market insights, and broker best practices curated by REBX.",
    url: "https://rebx.app/blog",
    type: "website",
  },
};

function formatPublishedDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default async function BlogIndexPage(props: {
  searchParams: Promise<{ q?: string; tag?: string; page?: string }>;
}) {
  const params = await props.searchParams;
  const q = params.q?.trim() || "";
  const tag = params.tag?.trim() || "";
  const page = Math.max(1, Number(params.page || "1") || 1);

  const { items, total, pageSize } = await getPublishedBlogPosts({
    page,
    pageSize: 12,
    q: q || undefined,
    tag: tag || undefined,
  });

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
      <header className="mb-10 border-b border-neutral-200 pb-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">
          REBX Editorial
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-neutral-900 sm:text-4xl">
          Real Estate Insights &amp; Guides
        </h1>
        <p className="mt-3 max-w-2xl text-base text-neutral-600">
          Practical, educational articles on Indian real estate, property evaluation,
          and brokerage workflows.
        </p>

        <form method="GET" action="/blog" className="mt-6 flex max-w-md gap-2">
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="Search articles..."
            className="flex-1 rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none"
          />
          {tag ? <input type="hidden" name="tag" value={tag} /> : null}
          <button
            type="submit"
            className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
          >
            Search
          </button>
        </form>

        {tag || q ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-neutral-600">
            <span>
              Showing {total} {total === 1 ? "article" : "articles"}
              {tag ? ` tagged "${tag}"` : ""}
              {q ? ` matching "${q}"` : ""}
            </span>
            <Link
              href="/blog"
              className="font-medium text-emerald-700 hover:underline"
            >
              Clear filters
            </Link>
          </div>
        ) : null}
      </header>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-neutral-300 bg-neutral-50 px-6 py-16 text-center">
          <h2 className="text-lg font-semibold text-neutral-900">
            No published articles yet
          </h2>
          <p className="mt-2 text-sm text-neutral-600">
            Approved editorial articles will appear here once published.
          </p>
        </div>
      ) : (
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((post) => (
            <article
              key={post.id}
              className="flex flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white transition hover:border-neutral-300 hover:shadow-sm"
            >
              <Link href={`/blog/${post.slug}`} className="block">
                {post.coverImageUrl ? (
                  <img
                    src={post.coverImageUrl}
                    alt={post.title}
                    className="h-48 w-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex h-48 w-full items-center justify-center bg-neutral-100 text-xs font-medium text-neutral-400">
                    REBX Editorial
                  </div>
                )}
              </Link>

              <div className="flex flex-1 flex-col p-5">
                <div className="flex items-center gap-2 text-xs text-neutral-500">
                  <time dateTime={post.publishedAt}>
                    {formatPublishedDate(post.publishedAt)}
                  </time>
                  <span>&middot;</span>
                  <span>{post.readingTimeMinutes} min read</span>
                </div>

                <h2 className="mt-2 text-lg font-semibold leading-snug text-neutral-900">
                  <Link
                    href={`/blog/${post.slug}`}
                    className="hover:text-emerald-700"
                  >
                    {post.title}
                  </Link>
                </h2>

                <p className="mt-2 line-clamp-3 flex-1 text-sm leading-relaxed text-neutral-600">
                  {post.excerpt || post.metaDescription}
                </p>

                {post.tags.length > 0 ? (
                  <div className="mt-4 flex flex-wrap gap-1.5">
                    {post.tags.slice(0, 3).map((itemTag) => (
                      <Link
                        key={itemTag}
                        href={`/blog?tag=${encodeURIComponent(itemTag)}`}
                        className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs font-medium text-neutral-700 hover:bg-neutral-200"
                      >
                        {itemTag}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}

      {totalPages > 1 ? (
        <nav
          aria-label="Blog pagination"
          className="mt-10 flex items-center justify-center gap-3"
        >
          {page > 1 ? (
            <Link
              href={`/blog?page=${page - 1}${q ? `&q=${encodeURIComponent(q)}` : ""}${tag ? `&tag=${encodeURIComponent(tag)}` : ""}`}
              className="rounded-lg border border-neutral-300 px-3.5 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
            >
              Previous
            </Link>
          ) : null}
          <span className="text-sm text-neutral-600">
            Page {page} of {totalPages}
          </span>
          {page < totalPages ? (
            <Link
              href={`/blog?page=${page + 1}${q ? `&q=${encodeURIComponent(q)}` : ""}${tag ? `&tag=${encodeURIComponent(tag)}` : ""}`}
              className="rounded-lg border border-neutral-300 px-3.5 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
            >
              Next
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
