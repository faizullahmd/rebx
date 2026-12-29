import Link from "next/link";
import type { BlogImageItem } from "@/lib/data/blog";
import {
  parseInlineMarkdown,
  parseMarkdownBlocks,
  planArticleSectionImages,
  type InlineToken,
} from "@/lib/blog/markdown";

function renderInlineTokens(tokens: InlineToken[], keyPrefix: string) {
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case "bold":
        return (
          <strong key={key} className="font-semibold text-neutral-900">
            {token.text}
          </strong>
        );
      case "italic":
        return (
          <em key={key} className="italic">
            {token.text}
          </em>
        );
      case "code":
        return (
          <code
            key={key}
            className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[0.9em] text-neutral-800"
          >
            {token.text}
          </code>
        );
      case "link":
        if (token.href.startsWith("/")) {
          return (
            <Link
              key={key}
              href={token.href}
              className="font-medium text-emerald-700 underline decoration-emerald-300 underline-offset-2 hover:text-emerald-800"
            >
              {token.text}
            </Link>
          );
        }
        return (
          <a
            key={key}
            href={token.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-emerald-700 underline decoration-emerald-300 underline-offset-2 hover:text-emerald-800"
          >
            {token.text}
          </a>
        );
      default:
        return <span key={key}>{token.text}</span>;
    }
  });
}

function InlineSectionFigure({
  image,
  fallbackAlt,
}: {
  image: BlogImageItem;
  fallbackAlt: string;
}) {
  return (
    <figure className="my-7 overflow-hidden rounded-2xl border border-neutral-200 bg-neutral-50 shadow-sm">
      <img
        src={image.url}
        alt={image.alt || fallbackAlt}
        className="max-h-[420px] w-full object-cover"
        loading="lazy"
      />
      {(image.caption || image.alt) && (
        <figcaption className="border-t border-neutral-200/80 bg-white px-4 py-2.5 text-xs leading-relaxed text-neutral-600">
          {image.caption || image.alt}
        </figcaption>
      )}
    </figure>
  );
}

export default function ArticleContentRenderer({
  content,
  title,
  coverImageUrl,
  images,
}: {
  content: string;
  title: string;
  coverImageUrl: string | null;
  images: BlogImageItem[];
}) {
  const blocks = parseMarkdownBlocks(content);
  const { inlineImagesByBlockIndex, galleryImages } = planArticleSectionImages({
    blocks,
    coverImageUrl,
    images,
  });

  return (
    <>
      <div className="mt-8 space-y-5 text-[16.5px] leading-relaxed text-neutral-700">
        {blocks.map((block, index) => {
          const attachedImages = inlineImagesByBlockIndex.get(index) ?? [];
          let element: React.ReactNode = null;

          switch (block.type) {
            case "h2":
              element = (
                <h2
                  key={`block-${index}`}
                  className="pt-5 text-2xl font-bold tracking-tight text-neutral-900 sm:text-[26px]"
                >
                  {renderInlineTokens(
                    parseInlineMarkdown(block.text),
                    `h2-${index}`
                  )}
                </h2>
              );
              break;
            case "h3":
              element = (
                <h3
                  key={`block-${index}`}
                  className="pt-3 text-xl font-semibold text-neutral-900"
                >
                  {renderInlineTokens(
                    parseInlineMarkdown(block.text),
                    `h3-${index}`
                  )}
                </h3>
              );
              break;
            case "ul":
              element = (
                <ul
                  key={`block-${index}`}
                  className="list-disc space-y-2.5 pl-6 text-neutral-700 marker:text-emerald-600"
                >
                  {block.items.map((item, itemIdx) => (
                    <li key={itemIdx} className="leading-7">
                      {renderInlineTokens(
                        parseInlineMarkdown(item),
                        `ul-${index}-${itemIdx}`
                      )}
                    </li>
                  ))}
                </ul>
              );
              break;
            case "ol":
              element = (
                <ol
                  key={`block-${index}`}
                  className="list-decimal space-y-2.5 pl-6 text-neutral-700 marker:font-semibold marker:text-emerald-700"
                >
                  {block.items.map((item, itemIdx) => (
                    <li key={itemIdx} className="leading-7">
                      {renderInlineTokens(
                        parseInlineMarkdown(item),
                        `ol-${index}-${itemIdx}`
                      )}
                    </li>
                  ))}
                </ol>
              );
              break;
            case "blockquote":
              element = (
                <blockquote
                  key={`block-${index}`}
                  className="rounded-r-xl border-l-4 border-emerald-600 bg-emerald-50/50 px-4 py-3 text-neutral-800 italic"
                >
                  {renderInlineTokens(
                    parseInlineMarkdown(block.text),
                    `bq-${index}`
                  )}
                </blockquote>
              );
              break;
            case "hr":
              element = (
                <hr
                  key={`block-${index}`}
                  className="my-8 border-neutral-200"
                />
              );
              break;
            default:
              element = (
                <p
                  key={`block-${index}`}
                  className="text-base leading-[1.8] text-neutral-700 sm:text-[17px]"
                >
                  {renderInlineTokens(
                    parseInlineMarkdown(block.text),
                    `p-${index}`
                  )}
                </p>
              );
              break;
          }

          if (attachedImages.length === 0) {
            return element;
          }

          return (
            <div key={`section-wrap-${index}`} className="space-y-5">
              {element}
              {attachedImages.map((img, imgIdx) => (
                <InlineSectionFigure
                  key={`${img.url}-${imgIdx}`}
                  image={img}
                  fallbackAlt={title}
                />
              ))}
            </div>
          );
        })}
      </div>

      {galleryImages.length > 0 ? (
        <section className="mt-12 border-t border-neutral-200 pt-8">
          <h2 className="text-lg font-semibold text-neutral-900">
            Visual Highlights
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {galleryImages.map((img, idx) => (
              <figure
                key={`${img.url}-${idx}`}
                className="overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50"
              >
                <img
                  src={img.url}
                  alt={img.alt || title}
                  className="h-48 w-full object-cover"
                  loading="lazy"
                />
                {(img.caption || img.alt) ? (
                  <figcaption className="px-3 py-2 text-xs text-neutral-600">
                    {img.caption || img.alt}
                  </figcaption>
                ) : null}
              </figure>
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}
