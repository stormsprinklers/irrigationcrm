import { NextResponse } from "next/server";
import { unauthorizedResponse } from "@/lib/api-auth";
import { RequestConflict } from "@/lib/create-request";

export function requestError(error: unknown) {
  if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
  if (error instanceof RequestConflict) {
    return NextResponse.json({ error: "Request conflict. Check the record before retrying." }, { status: 409 });
  }
  if (error instanceof SyntaxError) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  console.error("CRM request failed", error instanceof Error ? error.name : "Unknown");
  return NextResponse.json({ error: "Could not complete the request. Retry with the same details." }, { status: 500 });
}

export function validFields(input: unknown, fields: string[], max = 128) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  return fields.every(key => {
    const value = (input as Record<string, unknown>)[key];
    return value == null || (typeof value === "string" && value.length <= max);
  });
}
