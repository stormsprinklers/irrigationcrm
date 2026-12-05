import { NextRequest, NextResponse } from "next/server";
import { badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";

const stringValue = (value: unknown) => String(value ?? "").trim() || null;

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSessionUser(request);
    const { id } = await context.params;
    const body = await request.json();
    const competitor = await prisma.competitorBrand.findFirst({
      where: { id, companyId: user.companyId, isActive: true },
      include: { profiles: { select: { id: true, placeId: true, cid: true } } },
    });
    if (!competitor) return badRequestResponse("Competitor not found");

    const placeId = stringValue(body.placeId ?? body.place_id);
    const cid = stringValue(body.cid);
    if (!placeId && !cid) {
      return badRequestResponse("Choose a discovered Google Business Profile with a Place ID or CID");
    }
    const duplicate = competitor.profiles.some(
      (profile) =>
        (placeId && profile.placeId === placeId) ||
        (cid && profile.cid === cid)
    );
    if (duplicate) return badRequestResponse("That GBP location is already assigned to this competitor");

    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    const profile = await prisma.competitorGbpProfile.create({
      data: {
        competitorId: competitor.id,
        title: stringValue(body.title) ?? competitor.name,
        placeId,
        cid,
        address: stringValue(body.address),
        latitude: Number.isFinite(latitude) ? latitude : null,
        longitude: Number.isFinite(longitude) ? longitude : null,
        primaryCategory: stringValue(body.category),
        phone: stringValue(body.phone),
        websiteUrl: stringValue(body.url),
        domain: stringValue(body.domain),
        isPrimary: competitor.profiles.length === 0,
      },
    });
    return NextResponse.json({ profile }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message !== "Unauthorized") {
      return badRequestResponse(error.message);
    }
    return unauthorizedResponse();
  }
}
