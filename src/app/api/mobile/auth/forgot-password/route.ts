import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendPasswordResetEmail } from "@/lib/email";
import { buildResetUrl, createPasswordResetToken } from "@/lib/password-reset-tokens";
import { ForgotPasswordSchema } from "@/lib/validation/account";

export const dynamic = "force-dynamic";

const GENERIC_MESSAGE =
  "If an account exists for that email, we've sent a password reset link.";
const TOKEN_TTL_MS = 60 * 60 * 1000;

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = ForgotPasswordSchema.safeParse(body);

    if (parsed.success) {
      const email = parsed.data.email.toLowerCase();
      const user = await prisma.user.findUnique({
        where: { email },
        select: { id: true, email: true },
      });

      if (user) {
        await prisma.passwordResetToken.deleteMany({
          where: { userId: user.id, usedAt: null },
        });
        const rawToken = await createPasswordResetToken(user.id, TOKEN_TTL_MS);
        const host = req.headers.get("host") ?? "localhost:3000";
        const resetUrl = buildResetUrl(host, rawToken);
        await sendPasswordResetEmail(user.email, resetUrl).catch((err) => {
          console.warn("Mobile password reset email skipped:", err);
        });
      }
    }

    return NextResponse.json({
      success: true,
      data: { message: GENERIC_MESSAGE },
    });
  } catch (error) {
    console.error("POST /api/mobile/auth/forgot-password error:", error);
    return NextResponse.json(
      { success: true, data: { message: GENERIC_MESSAGE } }
    );
  }
}
