import { createCipheriv, createDecipheriv, randomBytes, hkdfSync } from "node:crypto";

function key() {
  const secret = process.env.HIRING_ENCRYPTION_SECRET || process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Hiring storage key unavailable");
  return Buffer.from(hkdfSync("sha256",secret,"radar","hiring-storage-v1",32));
}
export function seal(value:string, context:string) {
  const iv=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",key(),iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted=Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString("base64");
}
export function unseal(value:string, context:string) {
  const data=Buffer.from(value,"base64");
  const cipher=createDecipheriv("aes-256-gcm",key(),data.subarray(0,12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(data.subarray(12,28));
  return Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString("utf8");
}
