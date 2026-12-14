import { describe, it, expect, vi } from "vitest";
import {
  FacebookPublishAdapter,
  FacebookPublishError,
  FacebookVideoValidationError,
} from "@/lib/publishing-worker/adapters/facebook";
import {
  YouTubePublishAdapter,
  YouTubeVideoValidationError,
} from "@/lib/publishing-worker/adapters/youtube";

/**
 * Spaces/S3 presigned GetObject URLs are signed for GET, so a HEAD request to them is
 * rejected (403). Publishing adapters must size and read the video with GET + Range.
 */
const URL_ONLY_ASSET = { assetUrl: "https://nyc3.digitaloceanspaces.com/bucket/v.mp4?X-Amz-Signature=abc" } as any;
const signal = new AbortController().signal;

function rangeResponse(total: number, body = "x") {
  return new Response(body, { status: 206, headers: { "content-range": `bytes 0-0/${total}` } });
}

describe("Facebook adapter with a presigned Spaces URL", () => {
  it("sizes the video from a 1-byte GET Range request, never HEAD first", async () => {
    const fetchMock = vi.fn(async () => rangeResponse(5_000_000));
    const adapter: any = new FacebookPublishAdapter({ fetchFn: fetchMock as any });

    await expect(adapter.resolveVideoSize(URL_ONLY_ASSET, signal)).resolves.toBe(5_000_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>).Range).toBe("bytes=0-0");
  });

  it("uses Content-Length when the server ignores Range and returns 200", async () => {
    const fetchMock = vi.fn(async () => new Response("x", { status: 200, headers: { "content-length": "1234" } }));
    const adapter: any = new FacebookPublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.resolveVideoSize(URL_ONLY_ASSET, signal)).resolves.toBe(1234);
  });

  it("falls back to HEAD when the Range GET is rejected", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("denied", { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { "content-length": "777" } }));
    const adapter: any = new FacebookPublishAdapter({ fetchFn: fetchMock as any });

    await expect(adapter.resolveVideoSize(URL_ONLY_ASSET, signal)).resolves.toBe(777);
    expect((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].method).toBe("HEAD");
  });

  it("returns 0 (unknown) when neither request reveals the size, and ignores a failed HEAD", async () => {
    const fetchMock = vi.fn(async () => new Response("denied", { status: 403, headers: { "content-length": "9" } }));
    const adapter: any = new FacebookPublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.resolveVideoSize(URL_ONLY_ASSET, signal)).resolves.toBe(0);
  });

  it("reads a chunk from the URL with the right Range header when there is no local file", async () => {
    const fetchMock = vi.fn(async () => new Response(Buffer.from("abcdef"), { status: 206 }));
    const adapter: any = new FacebookPublishAdapter({ fetchFn: fetchMock as any });

    const chunk = await adapter.readVideoChunk(URL_ONLY_ASSET, 100, 106, signal);

    expect(Buffer.from(chunk).toString()).toBe("abcdef");
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>).Range).toBe("bytes=100-105");
  });

  it("marks 5xx and 429 chunk fetch failures retryable, 403 not", async () => {
    for (const [status, retryable] of [[503, true], [429, true], [403, false]] as const) {
      const fetchMock = vi.fn(async () => new Response("err", { status }));
      const adapter: any = new FacebookPublishAdapter({ fetchFn: fetchMock as any });
      const err = await adapter.readVideoChunk(URL_ONLY_ASSET, 0, 10, signal).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(FacebookPublishError);
      expect((err as FacebookPublishError).isRetryable).toBe(retryable);
    }
  });

  it("throws a validation error when the asset has neither a local file nor a URL", async () => {
    const adapter: any = new FacebookPublishAdapter({ fetchFn: vi.fn() as any });
    await expect(adapter.readVideoChunk({} as any, 0, 10, signal)).rejects.toBeInstanceOf(
      FacebookVideoValidationError
    );
  });
});

describe("YouTube adapter with a presigned Spaces URL", () => {
  it("sizes the video from a 1-byte GET Range request", async () => {
    const fetchMock = vi.fn(async () => rangeResponse(8_000_000));
    const adapter: any = new YouTubePublishAdapter({ fetchFn: fetchMock as any });

    await expect(adapter.resolveVideoSize(URL_ONLY_ASSET, signal)).resolves.toBe(8_000_000);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>).Range).toBe("bytes=0-0");
  });

  it("falls back to HEAD when the Range GET is rejected", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("denied", { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { "content-length": "4321" } }));
    const adapter: any = new YouTubePublishAdapter({ fetchFn: fetchMock as any });

    await expect(adapter.resolveVideoSize(URL_ONLY_ASSET, signal)).resolves.toBe(4321);
    expect((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].method).toBe("HEAD");
  });

  it("throws a validation error when the size cannot be determined", async () => {
    const fetchMock = vi.fn(async () => new Response("denied", { status: 403, headers: { "content-length": "9" } }));
    const adapter: any = new YouTubePublishAdapter({ fetchFn: fetchMock as any });
    await expect(adapter.resolveVideoSize(URL_ONLY_ASSET, signal)).rejects.toBeInstanceOf(
      YouTubeVideoValidationError
    );
  });
});
