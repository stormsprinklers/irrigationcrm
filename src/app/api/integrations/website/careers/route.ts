import sharp from "sharp";
import { NextRequest, NextResponse } from "next/server";
import { IntegrationType } from "@prisma/client";
import { authenticateIntegration, isIntegrationContext } from "@/lib/integrations/auth";
import { logIntegrationAudit } from "@/lib/integrations/audit";
import { websiteCareersApplicationSchema } from "@/lib/integrations/schemas";
import { createApplicantFromCareers } from "@/lib/hiring/applicants";

export async function POST(request: NextRequest) {
  const auth = await authenticateIntegration(request, IntegrationType.WEBSITE);
  if (!isIntegrationContext(auth)) return auth;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = websiteCareersApplicationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    if (request.nextUrl.pathname.endsWith("/screened") || parsed.data.licenseJpeg || parsed.data.screening) {
      const {licenseJpeg, screening,jobSlug} = parsed.data;
      if (!licenseJpeg || !screening || (jobSlug.startsWith("residential-irrigation-repair-technician-") && screening.english !== "yes"))
        return NextResponse.json({error:"Incomplete screening"},{status:400});
      const photo = sharp(Buffer.from(licenseJpeg,"base64"),{limitInputPixels:3000000});
      const info=await photo.metadata().catch(()=>null);
      if (!info || info.format!=="jpeg" || Math.min(info.width,info.height)<250)
        return NextResponse.json({error:"Invalid image"},{status:400});
      parsed.data.licenseJpeg=(await photo.jpeg({quality:90}).toBuffer()).toString("base64");
    }
    const result = await createApplicantFromCareers(auth.companyId, parsed.data);
    await logIntegrationAudit({
      companyId: auth.companyId,
      integrationType: IntegrationType.WEBSITE,
      action: "website.careers.create",
      payload: { applicantId: result.applicant.id },
      status: "success",
    });
    return NextResponse.json(
      {
        licenseStored: Boolean(parsed.data.licenseJpeg && result.created),
        applicantId: result.applicant.id,
        created: result.created,
        stage: result.applicant.stage,
        aiScore: result.applicant.aiScore,
      },
      { status: result.created ? 201 : 200 }
    );
  } catch (err) {
    const message = "Failed to create applicant";
    await logIntegrationAudit({
      companyId: auth.companyId,
      integrationType: IntegrationType.WEBSITE,
      action: "website.careers.create",
      payload: {jobSlug:parsed.data.jobSlug},
      status: "error",
      error: message,
    });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
