import "server-only";

import type { SocialPlatform } from "@prisma/client";
import {
  AdapterNotRegisteredError,
  type PublishPlatformAdapter,
} from "./types";
import { InstagramPublishAdapter } from "./adapters/instagram";
import { YouTubePublishAdapter } from "./adapters/youtube";
import { FacebookPublishAdapter } from "./adapters/facebook";

/**
 * Registry of platform-specific publishing adapters.
 *
 * In Phase 3B, this establishes the strict architectural boundary for Phase 3C adapters.
 * If a job claims a platform with no registered adapter, it raises an AdapterNotRegisteredError,
 * preventing any fake publishing success or dangling leases.
 *
 * X (Twitter) publishing is deferred and rejected with an explicit deferral notice.
 */
export class PublishingAdapterRegistry {
  private readonly adapters = new Map<SocialPlatform, PublishPlatformAdapter>();

  /**
   * Registers a platform publishing adapter.
   */
  public register(adapter: PublishPlatformAdapter): void {
    if (adapter.platform === "X") {
      throw new Error(
        "Cannot register publishing adapter for X (Twitter): automatic publishing to X is currently deferred. Please use the manual sharing card below."
      );
    }
    this.adapters.set(adapter.platform, adapter);
  }

  /**
   * Returns the registered adapter for the platform or throws an explicit AdapterNotRegisteredError.
   */
  public get(platform: SocialPlatform): PublishPlatformAdapter {
    if (platform === "X") {
      throw new AdapterNotRegisteredError(
        "X",
        "Automatic publishing to X (Twitter) is currently deferred. Please use the manual sharing card below."
      );
    }

    const adapter = this.adapters.get(platform);
    if (!adapter) {
      throw new AdapterNotRegisteredError(platform);
    }
    return adapter;
  }

  /**
   * Checks whether an adapter is registered for the platform.
   */
  public has(platform: SocialPlatform): boolean {
    if (platform === "X") return false;
    return this.adapters.has(platform);
  }

  /**
   * Unregisters an adapter (useful in testing).
   */
  public unregister(platform: SocialPlatform): void {
    this.adapters.delete(platform);
  }

  /**
   * Clears all registered adapters (useful in testing).
   */
  public clear(): void {
    this.adapters.clear();
  }
}

/**
 * Creates an adapter registry pre-configured with active Phase 3C platform adapters.
 * Instagram Reels, YouTube video, and Facebook Page video adapters are registered; X is deferred.
 */
export function createDefaultAdapterRegistry(): PublishingAdapterRegistry {
  const registry = new PublishingAdapterRegistry();
  registry.register(new InstagramPublishAdapter());
  registry.register(new YouTubePublishAdapter());
  registry.register(new FacebookPublishAdapter());
  return registry;
}
