import { API_BASE_URL } from "@/config/env";
import { getStoredToken } from "@/auth/tokenStore";
import type { ApiResponse } from "@/types";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.status = status;
  }
}

export async function apiRequestWithMeta<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    body?: unknown;
    auth?: boolean;
    signal?: AbortSignal;
  } = {}
): Promise<ApiResponse<T>> {
  const { method = "GET", body, auth = true, signal } = options;
  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (auth) {
    const token = await getStoredToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${API_BASE_URL}${normalizedPath}`;

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      signal,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError(
      `Could not reach ${API_BASE_URL}. Make sure "npm run dev" is running and your phone is on the same Wi-Fi.`,
      0
    );
  }

  const json = (await res.json().catch(() => null)) as ApiResponse<T> | null;
  if (!res.ok || !json || !json.success) {
    throw new ApiError(
      json?.error || `Request failed (${res.status})`,
      res.status
    );
  }

  return json;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    body?: unknown;
    auth?: boolean;
    signal?: AbortSignal;
  } = {}
): Promise<T> {
  const json = await apiRequestWithMeta<T>(path, options);
  return json.data as T;
}
