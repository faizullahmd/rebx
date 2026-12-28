import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";
import { PasswordSchema } from "@/lib/validation/auth";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const authUser = await getMobileAuthUser(req);
  if (!authUser) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => null);
    const currentPassword =
      typeof body?.currentPassword === "string" ? body.currentPassword : "";
    const newPassword =
      typeof body?.newPassword === "string" ? body.newPassword : "";

    if (!currentPassword) {
      return NextResponse.json(
        { success: false, error: "Current password is required." },
        { status: 400 }
      );
    }

    const parsedNew = PasswordSchema.safeParse(newPassword);
    if (!parsedNew.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedNew.error.issues[0]?.message || "New password is too weak.",
        },
        { status: 400 }
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: authUser.id },
      select: { id: true, passwordHash: true },
    });
    if (!user?.passwordHash) {
      return NextResponse.json({ success: false, error: "Account not found." }, { status: 404 });
    }

    const matches = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!matches) {
      return NextResponse.json(
        { success: false, error: "Current password is incorrect." },
        { status: 401 }
      );
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    return NextResponse.json({
      success: true,
      data: { message: "Password updated successfully." },
    });
  } catch (error) {
    console.error("POST /api/mobile/profile/password error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to change password." },
      { status: 500 }
    );
  }
}
