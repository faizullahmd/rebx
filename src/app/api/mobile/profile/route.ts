import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";
import { normalizeUsername, validateUsernameFormat } from "@/lib/validation/username";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const authUser = await getMobileAuthUser(req);
  if (!authUser) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { id: authUser.id },
    select: {
      id: true,
      name: true,
      email: true,
      username: true,
      role: true,
      agentProfile: {
        select: {
          agencyName: true,
          licenseNo: true,
          phone: true,
          bio: true,
          whatsappOptIn: true,
        },
      },
      developerProfile: {
        select: {
          companyName: true,
          phone: true,
          website: true,
        },
      },
      customerProfile: {
        select: { phone: true },
      },
    },
  });

  if (!user) {
    return NextResponse.json({ success: false, error: "User not found" }, { status: 404 });
  }

  return NextResponse.json({ success: true, data: user });
}

export async function PATCH(req: Request) {
  const authUser = await getMobileAuthUser(req);
  if (!authUser) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => null);
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const rawUsername = typeof body?.username === "string" ? body.username.trim() : "";

    if (name.length < 2) {
      return NextResponse.json(
        { success: false, error: "Name must be at least 2 characters." },
        { status: 400 }
      );
    }

    let nextUsername: string | null | undefined = undefined;
    if (rawUsername) {
      const check = validateUsernameFormat(rawUsername);
      if (!check.valid) {
        return NextResponse.json(
          { success: false, error: check.error || "Invalid username format." },
          { status: 400 }
        );
      }
      const normalized = normalizeUsername(rawUsername);
      const taken = await prisma.user.findUnique({
        where: { username: normalized },
        select: { id: true },
      });
      if (taken && taken.id !== authUser.id) {
        return NextResponse.json(
          { success: false, error: "That username is already taken." },
          { status: 409 }
        );
      }
      nextUsername = normalized;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.user.update({
        where: { id: authUser.id },
        data: {
          name,
          ...(nextUsername !== undefined ? { username: nextUsername } : {}),
        },
        select: {
          id: true,
          name: true,
          email: true,
          username: true,
          role: true,
        },
      });

      if (authUser.role === "AGENT") {
        await tx.agentProfile.upsert({
          where: { userId: authUser.id },
          create: {
            userId: authUser.id,
            agencyName: typeof body?.agencyName === "string" ? body.agencyName.trim() || null : null,
            licenseNo: typeof body?.licenseNo === "string" ? body.licenseNo.trim() || null : null,
            phone: typeof body?.phone === "string" ? body.phone.trim() || null : null,
            bio: typeof body?.bio === "string" ? body.bio.trim() || null : null,
            whatsappOptIn: Boolean(body?.whatsappOptIn),
          },
          update: {
            ...(body?.agencyName !== undefined
              ? { agencyName: String(body.agencyName || "").trim() || null }
              : {}),
            ...(body?.licenseNo !== undefined
              ? { licenseNo: String(body.licenseNo || "").trim() || null }
              : {}),
            ...(body?.phone !== undefined
              ? { phone: String(body.phone || "").trim() || null }
              : {}),
            ...(body?.bio !== undefined
              ? { bio: String(body.bio || "").trim() || null }
              : {}),
            ...(body?.whatsappOptIn !== undefined
              ? { whatsappOptIn: Boolean(body.whatsappOptIn) }
              : {}),
          },
        });
      } else if (authUser.role === "DEVELOPER") {
        const companyName =
          typeof body?.companyName === "string" && body.companyName.trim()
            ? body.companyName.trim()
            : name;
        await tx.developerProfile.upsert({
          where: { userId: authUser.id },
          create: {
            userId: authUser.id,
            companyName,
            phone: typeof body?.phone === "string" ? body.phone.trim() || null : null,
            website: typeof body?.website === "string" ? body.website.trim() || null : null,
          },
          update: {
            companyName,
            ...(body?.phone !== undefined
              ? { phone: String(body.phone || "").trim() || null }
              : {}),
            ...(body?.website !== undefined
              ? { website: String(body.website || "").trim() || null }
              : {}),
          },
        });
      } else if (authUser.role === "CUSTOMER" && body?.phone !== undefined) {
        await tx.customerProfile.upsert({
          where: { userId: authUser.id },
          create: {
            userId: authUser.id,
            phone: String(body.phone || "").trim() || null,
          },
          update: {
            phone: String(body.phone || "").trim() || null,
          },
        });
      }

      return u;
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json(
        { success: false, error: "That username is already taken." },
        { status: 409 }
      );
    }
    console.error("PATCH /api/mobile/profile error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to update profile." },
      { status: 500 }
    );
  }
}
