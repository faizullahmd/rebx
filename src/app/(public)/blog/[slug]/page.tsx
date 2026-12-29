import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ArticleContentRenderer from "@/components/blog/ArticleContentRenderer";
import {
  getPublishedBlogPostBySlug,
  getRelatedPublishedBlogPosts,
} from "@/lib/data/blog";

export const dynamic = "force-dynamic";

export async function generateMetadata(props: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await props.params;
  const post = await getPublishedBlogPostBySlug(slug);

  if (!post) {
    return {
      title: "Article Not Found | REBX Blog",
    };
  }

  const canonicalUrl = `https://rebx.app/blog/${post.slug}`;
  return {
    title: post.seoTitle || post.title,
    description: post.metaDescription,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title: post.seoTitle || post.title,
      description: post.metaDescription,
      url: canonicalUrl,
      type: "article",
      publishedTime: post.publishedAt,
      tags: post.tags,
      ...(post.coverImageUrl
        ? { images: [{ url: post.coverImageUrl, alt: post.title }] }
        : {}),
    },
  };
}

export default async function BlogDetailPage(props: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await props.params;
  const post = await getPublishedBlogPostBySlug(slug);

  if (!post) {
    notFound();
  }

  const relatedPosts = await getRelatedPublishedBlogPosts({
    currentPostId: post.id,
    category: post.category,
    tags: post.tags,
    limit: 3,
  });

  const coverImageMeta = post.coverImageUrl
    ? post.images.find((img) => img.url === post.coverImageUrl)
    : undefined;

  const formattedDate = new Date(post.publishedAt).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: post.seoTitle || post.title,
    description: post.metaDescription,
    datePublished: post.publishedAt,
    mainEntityOfPage: `https://rebx.app/blog/${post.slug}`,
    ...(post.coverImageUrl ? { image: [post.coverImageUrl] } : {}),
    publisher: {
      "@type": "Organization",
      name: "REBX",
      url: "https://rebx.app",
    },
  };

  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <script
        type="application/ld+json"
        // Escape "<" so a title containing "</script>" cannot break out of this tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />

      <Link
        href="/blog"
        className="text-sm font-medium text-emerald-700 hover:underline"
      >
        &larr; Back to REBX Blog
      </Link>

      <header className="mt-6">
        {post.tags.length > 0 ? (
          <div className="mb-3 flex flex-wrap gap-2">
            {post.tags.map((tag) => (
              <Link
                key={tag}
                href={`/blog?tag=${encodeURIComponent(tag)}`}
                className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
              >
                {tag}
              </Link>
            ))}
          </div>
        ) : null}

        <h1 className="text-3xl font-bold tracking-tight text-neutral-900 sm:text-4xl">
          {post.title}
        </h1>

        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-neutral-500">
          <time dateTime={post.publishedAt}>{formattedDate}</time>
          <span>&middot;</span>
          <span>{post.readingTimeMinutes} min read</span>
          {post.wordCount > 0 ? (
            <>
              <span>&middot;</span>
              <span>{post.wordCount} words</span>
            </>
          ) : null}
        </div>
      </header>

      {post.coverImageUrl ? (
        <figure className="mt-8 overflow-hidden rounded-2xl border border-neutral-200 bg-neutral-50 shadow-sm">
          <img
            src={post.coverImageUrl}
            alt={coverImageMeta?.alt || post.title}
            className="max-h-[460px] w-full object-cover"
          />
          {coverImageMeta?.caption ? (
            <figcaption className="border-t border-neutral-200/80 bg-white px-4 py-2.5 text-xs leading-relaxed text-neutral-600">
              {coverImageMeta.caption}
            </figcaption>
          ) : null}
        </figure>
      ) : null}

      <ArticleContentRenderer
        content={post.content}
        title={post.title}
        coverImageUrl={post.coverImageUrl}
        images={post.images}
      />

      {/* REBX Call-to-Action */}
      <section className="mt-12 rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-emerald-50/60 p-6 sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
          REBX Real Estate Marketplace
        </p>
        <h2 className="mt-2 text-2xl font-bold tracking-tight text-neutral-900">
          Planning to Buy or Sell a Property?
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-neutral-600 sm:text-base">
          Explore property listings on REBX and take the next step towards your
          real estate goals.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link
            href="/listings"
            className="inline-flex items-center rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-800"
          >
            Explore Property Listings &rarr;
          </Link>
        </div>
      </section>

      {/* Related Published Articles */}
      {relatedPosts.length > 0 ? (
        <section className="mt-12 border-t border-neutral-200 pt-10">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-xl font-bold tracking-tight text-neutral-900">
              Related Articles
            </h2>
            <Link
              href="/blog"
              className="text-sm font-medium text-emerald-700 hover:underline"
            >
              View all articles
            </Link>
          </div>
          <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {relatedPosts.map((related) => (
              <Link
                key={related.id}
                href={`/blog/${related.slug}`}
                className="group flex flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white transition hover:border-emerald-300 hover:shadow-md"
              >
                {related.coverImageUrl ? (
                  <img
                    src={related.coverImageUrl}
                    alt={related.title}
                    className="h-36 w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                    loading="lazy"
                  />
                ) : null}
                <div className="flex flex-1 flex-col p-4">
                  <h3 className="line-clamp-2 text-base font-semibold text-neutral-900 group-hover:text-emerald-700">
                    {related.title}
                  </h3>
                  {(related.excerpt || related.metaDescription) ? (
                    <p className="mt-2 line-clamp-3 text-xs leading-5 text-neutral-600">
                      {related.excerpt || related.metaDescription}
                    </p>
                  ) : null}
                  <span className="mt-auto pt-3 text-xs font-medium text-emerald-700">
                    {related.readingTimeMinutes} min read &rarr;
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </article>
  );
}
