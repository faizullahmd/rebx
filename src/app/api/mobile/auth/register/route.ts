import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { nextUserId } from "@/lib/user-id";
import { sendWelcomeEmail } from "@/lib/email";
import { SignupFormSchema } from "@/lib/validation/auth";
import { normalizeUsername } from "@/lib/validation/username";
import { signMobileToken, toMobileSafeUser } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = SignupFormSchema.safeParse({
      name: body?.name ?? "",
      email: body?.email ?? "",
      password: body?.password ?? "",
      role: body?.role ?? "CUSTOMER",
      username: body?.username ?? "",
      companyName: body?.companyName ?? "",
    });

    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return NextResponse.json(
        {
          success: false,
          error: firstIssue?.message || "Please check your registration details.",
          errors: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const { name, password, role, username, companyName } = parsed.data;
    const email = parsed.data.email.toLowerCase();
    const normalizedUsername = username ? normalizeUsername(username) : null;

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        { success: false, error: "An account with this email already exists." },
        { status: 409 }
      );
    }

    if (normalizedUsername) {
      const existingUsername = await prisma.user.findUnique({
        where: { username: normalizedUsername },
      });
      if (existingUsername) {
        return NextResponse.json(
          {
            success: false,
            error: "This username is already taken. Please choose another.",
          },
          { status: 409 }
        );
      }
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const createdUser = await prisma.$transaction(async (tx) => {
      const id = await nextUserId(tx, role);
      return tx.user.create({
        data: {
          id,
          name,
          email,
          username: normalizedUsername,
          passwordHash,
          role,
          ...(role === "AGENT"
            ? { agentProfile: { create: {} } }
            : role === "DEVELOPER"
              ? { developerProfile: { create: { companyName: companyName || "" } } }
              : { customerProfile: { create: {} } }),
        },
        select: {
          id: true,
          name: true,
          email: true,
          username: true,
          role: true,
        },
      });
    });

    const host = req.headers.get("host") ?? "localhost:3000";
    const protocol = host.startsWith("localhost") || /^[\d.]+:/.test(host) ? "http" : "https";
    await sendWelcomeEmail(email, name, `${protocol}://${host}`).catch((err) => {
      console.warn("Mobile welcome email skipped:", err);
    });

    const safeUser = toMobileSafeUser(createdUser);
    const token = await signMobileToken(safeUser);

    return NextResponse.json(
      {
        success: true,
        data: {
          token,
          user: safeUser,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json(
        {
          success: false,
          error: "That email or username is already registered.",
        },
        { status: 409 }
      );
    }
    console.error("POST /api/mobile/auth/register error:", error);
    return NextResponse.json(
      { success: false, error: "Unable to create account right now." },
      { status: 500 }
    );
  }
}
