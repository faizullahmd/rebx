import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";

type AdminApiAuthResult =
  | { adminUser: { id: number; email: string; role: "ADMIN" }; errorResponse?: never }
  | { adminUser?: never; errorResponse: NextResponse };

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * Authorizes an admin-only API route request using NextAuth session + live DB role check.
 */
export async function requireAdminApi(): Promise<AdminApiAuthResult> {
  const session = await auth();
  if (!session?.user) {
    return {
      errorResponse: NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401, headers: NO_STORE_HEADERS }
      ),
    };
  }

  const numericId = Number(session.user.id);
  const currentUser = Number.isNaN(numericId)
    ? null
    : await prisma.user.findUnique({
        where: { id: numericId },
        select: { id: true, email: true, role: true },
      });

  if (!currentUser) {
    return {
      errorResponse: NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401, headers: NO_STORE_HEADERS }
      ),
    };
  }

  if (currentUser.role !== "ADMIN") {
    return {
      errorResponse: NextResponse.json(
        { success: false, error: "Forbidden: Administrator access required." },
        { status: 403, headers: NO_STORE_HEADERS }
      ),
    };
  }

  return {
    adminUser: { id: currentUser.id, email: currentUser.email, role: "ADMIN" },
  };
}

export function blogAdminErrorResponse(error: unknown, fallbackMessage: string) {
  if (
    error &&
    typeof error === "object" &&
    "statusCode" in error &&
    typeof (error as { statusCode: unknown }).statusCode === "number"
  ) {
    const err = error as unknown as { statusCode: number; message: string; code?: string };
    return NextResponse.json(
      { success: false, error: err.message, code: err.code },
      { status: err.statusCode, headers: NO_STORE_HEADERS }
    );
  }

  console.error(fallbackMessage, error);
  return NextResponse.json(
    { success: false, error: fallbackMessage },
    { status: 500, headers: NO_STORE_HEADERS }
  );
}
