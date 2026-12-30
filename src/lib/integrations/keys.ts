import { createHash, randomBytes } from "crypto";

const KEY_PREFIX = "crm_int_";

// The full key including scope is hashed for lookup. Removing a scope changes
// the digest. Existing hex-only credentials retain their integration type.
export function integrationMethodAllowed(rawKey: string, method: string) {
  if (rawKey.startsWith("crm_int_ro_")) return ["GET", "HEAD"].includes(method);
  if (rawKey.startsWith("crm_int_submit_")) return method === "POST";
  return true;
}

export function generateIntegrationKey(scope: "read" | "submit" | "full" = "full"): { rawKey: string; keyHash: string; keyPrefix: string } {
  const secret = randomBytes(32).toString("hex");
  const prefix = scope === "read" ? "crm_int_ro_" : scope === "submit" ? "crm_int_submit_" : KEY_PREFIX;
  const rawKey = prefix + secret;
  return {
    rawKey,
    keyHash: hashIntegrationKey(rawKey),
    keyPrefix: rawKey.slice(0, prefix.length + 8),
  };
}

export function hashIntegrationKey(rawKey: string): string {
  return createHash("sha256").update(rawKey).digest("hex");
}

export function extractIntegrationKey(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const headerKey = request.headers.get("x-integration-key");
  if (headerKey?.trim()) return headerKey.trim();
  return null;
}
