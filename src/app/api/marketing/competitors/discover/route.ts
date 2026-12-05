import { NextRequest, NextResponse } from "next/server";
import { badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { fetchMapsSerp, responseCost, resultItems } from "@/lib/dataforseo/client";

export async function POST(request: NextRequest) {
  try {
    await requireSessionUser(request);
    const body = await request.json();
    const keyword = String(body.keyword ?? "").trim();
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    if (!keyword || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return badRequestResponse("keyword, latitude, and longitude are required");
    }
    const response = await fetchMapsSerp({ keyword, latitude, longitude, depth: 20 });
    return NextResponse.json({ results: resultItems(response), costUsd: responseCost(response) });
  } catch (error) {
    if (error instanceof Error && error.message !== "Unauthorized") {
      return badRequestResponse(error.message);
    }
    return unauthorizedResponse();
  }
}
