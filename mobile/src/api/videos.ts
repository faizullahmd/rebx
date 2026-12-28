import { apiRequest } from "@/api/client";
import type { VideoItem } from "@/types";

export function fetchVideos() {
  return apiRequest<VideoItem[]>("/api/mobile/videos", { auth: false });
}
