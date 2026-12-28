import "server-only";

import { SignJWT, jwtVerify } from "jose";
import type { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";

const TOKEN_ISSUER = "rebx-mobile";
const TOKEN_AUDIENCE = "rebx-mobile-app";
const TOKEN_TTL = "30d";

export interface MobileAuthUser {
  id: number;
  name: string;
  email: string;
  username: string | null;
  role: Role;
}

function getJwtSecret(): Uint8Array {
  const configured =
    process.env.MOBILE_JWT_SECRET?.trim() ||
    process.env.AUTH_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim();

  if (configured) {
    return new TextEncoder().encode(configured);
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("MOBILE_JWT_SECRET or AUTH_SECRET must be set in production.");
  }

  return new TextEncoder().encode("rebx-local-dev-mobile-jwt-secret-change-in-prod");
}

export async function signMobileToken(user: {
  id: number;
  email: string;
  role: Role;
  name: string;
  username: string | null;
}): Promise<string> {
  return new SignJWT({
    email: user.email,
    role: user.role,
    name: user.name,
    username: user.username,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(user.id))
    .setIssuedAt()
    .setIssuer(TOKEN_ISSUER)
    .setAudience(TOKEN_AUDIENCE)
    .setExpirationTime(TOKEN_TTL)
    .sign(getJwtSecret());
}

export async function verifyMobileToken(
  token: string
): Promise<{ userId: number; role: Role } | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret(), {
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });
    const userId = Number(payload.sub);
    const role = payload.role as Role | undefined;
    if (!Number.isInteger(userId) || userId <= 0 || !role) {
      return null;
    }
    return { userId, role };
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

export async function getMobileAuthUser(
  req: Request
): Promise<MobileAuthUser | null> {
  const token = extractBearerToken(req);
  if (!token) return null;

  const claims = await verifyMobileToken(token);
  if (!claims) return null;

  const user = await prisma.user.findUnique({
    where: { id: claims.userId },
    select: {
      id: true,
      name: true,
      email: true,
      username: true,
      role: true,
    },
  });

  return user;
}

export function toMobileSafeUser(user: {
  id: number;
  name: string;
  email: string;
  username: string | null;
  role: Role;
}): MobileAuthUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    username: user.username,
    role: user.role,
  };
}
