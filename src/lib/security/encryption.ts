import crypto from "crypto";

/**
 * Server-side AES-256-GCM encryption for sensitive OAuth tokens and secrets.
 *
 * Requirements:
 * - AES-256-GCM authenticated symmetric encryption
 * - Unique 96-bit (12-byte) initialization vector (IV) per encryption
 * - 128-bit (16-byte) authentication tag to prevent tampering
 * - Key derived from process.env.SOCIAL_TOKEN_ENCRYPTION_KEY
 * - Mandatory in production: throws if SOCIAL_TOKEN_ENCRYPTION_KEY is missing in production
 * - Fallback to NEXTAUTH_SECRET only permitted in development / testing environments
 * - Versioned payload format supporting key rotation: `v1:ivHex:authTagHex:encryptedHex`
 *   (with backward compatibility for unversioned `ivHex:authTagHex:encryptedHex`)
 */

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12; // 96 bits recommended for GCM
const AUTH_TAG_LENGTH = 16; // 128 bits authentication tag
const CURRENT_KEY_VERSION = "v1";

/**
 * Derives a consistent 32-byte (256-bit) encryption key for a given key version.
 * In production, SOCIAL_TOKEN_ENCRYPTION_KEY is mandatory.
 */
function getDerivedKey(version: string = CURRENT_KEY_VERSION): Buffer {
  // If version-specific key env exists (e.g. SOCIAL_TOKEN_ENCRYPTION_KEY_V2), prefer it
  const versionSpecificEnv = process.env[`SOCIAL_TOKEN_ENCRYPTION_KEY_${version.toUpperCase()}`];
  const primaryKey = versionSpecificEnv || process.env.SOCIAL_TOKEN_ENCRYPTION_KEY;

  if (primaryKey) {
    return crypto.createHash("sha256").update(primaryKey, "utf8").digest();
  }

  // In production, fallback is strictly forbidden
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "SECURITY ERROR: SOCIAL_TOKEN_ENCRYPTION_KEY is mandatory in production environment."
    );
  }

  // Development/Test fallback
  const fallback =
    process.env.NEXTAUTH_SECRET ||
    "rebx-default-dev-social-token-encryption-key-32b";

  return crypto.createHash("sha256").update(fallback, "utf8").digest();
}

/**
 * Check whether a dedicated SOCIAL_TOKEN_ENCRYPTION_KEY is configured.
 */
export function isEncryptionConfigured(): boolean {
  return Boolean(process.env.SOCIAL_TOKEN_ENCRYPTION_KEY);
}

/**
 * Returns a non-reversible fingerprint of the active encryption key for diagnostics and audits.
 */
export function getEncryptionKeyFingerprint(version: string = CURRENT_KEY_VERSION): string {
  const key = getDerivedKey(version);
  return crypto.createHash("sha256").update(key).digest("hex").slice(0, 8);
}

/**
 * Encrypts a plaintext string (e.g., OAuth access token or refresh token) using AES-256-GCM.
 *
 * @param plainText The plaintext secret to encrypt
 * @returns The versioned ciphertext: `v1:ivHex:authTagHex:cipherHex`
 */
export function encryptToken(plainText: string): string {
  if (!plainText) {
    throw new Error("Cannot encrypt empty token payload");
  }

  const key = getDerivedKey(CURRENT_KEY_VERSION);
  const iv = crypto.randomBytes(IV_LENGTH);

  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });

  const encrypted = Buffer.concat([
    cipher.update(plainText, "utf8"),
    cipher.final(),
  ]);

  const authTag = cipher.getAuthTag();

  return `${CURRENT_KEY_VERSION}:${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts an AES-256-GCM ciphertext payload.
 * Supports both versioned (`v1:iv:tag:data`) and unversioned legacy (`iv:tag:data`) payloads.
 *
 * @param cipherText The serialized ciphertext
 * @returns The original plaintext token
 * @throws Error if the ciphertext format is invalid or if the authentication tag fails (tampered payload)
 */
export function decryptToken(cipherText: string): string {
  if (!cipherText || typeof cipherText !== "string") {
    throw new Error("Invalid ciphertext input");
  }

  const parts = cipherText.split(":");
  let version = CURRENT_KEY_VERSION;
  let ivHex: string;
  let authTagHex: string;
  let encryptedHex: string;

  if (parts.length === 4) {
    // Versioned format: `v1:iv:tag:data`
    [version, ivHex, authTagHex, encryptedHex] = parts;
  } else if (parts.length === 3) {
    // Legacy unversioned format: `iv:tag:data`
    [ivHex, authTagHex, encryptedHex] = parts;
  } else {
    throw new Error("Malformed ciphertext payload: expected [version:]iv:tag:data");
  }

  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const encrypted = Buffer.from(encryptedHex, "hex");

  if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error("Invalid initialization vector or auth tag length");
  }

  const key = getDerivedKey(version);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });

  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]);

  return decrypted.toString("utf8");
}
