import {getStripeClient} from "@/lib/stripe/client";
import {computeEnrollmentEndDate} from "@/lib/maintenance-plans/billing";
import {handleInvoicePaid} from "@/lib/stripe/webhooks";
import { NextRequest, NextResponse } from "next/server";
import type { UserRole } from "@prisma/client";
import { badRequestResponse, forbiddenResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { getAppBaseUrl } from "@/lib/app-url";
import { requireCardOnFileOrSetupUrl } from "@/lib/customers/stripe";
import { activateEnrollment } from "@/lib/maintenance-plans/queries";
import { canManageEnrollments } from "@/lib/maintenance-plans/permissions";
import { createEnrollmentSubscription, syncTemplateToStripe } from "@/lib/maintenance-plans/stripe-sync";
import { prisma } from "@/lib/prisma";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    if (!canManageEnrollments(user.role as UserRole)) return forbiddenResponse();

    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as {
      signer?:string;consent?:boolean;
      mobileReturn?: boolean;
      platform?: string;
    };
    const mobileReturn = body.mobileReturn === true || body.platform === "ios";

    const existing = await prisma.maintenancePlanEnrollment.findFirst({
      where: { id, companyId: user.companyId },
      include: {
        customer: true,
        template: {include:{addons:true}},
      },
    });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (existing.fieldCheckoutKey) return badRequestResponse("Finish field checkout in the app");
    if (existing.status !== "DRAFT" && existing.status !== "SENT") {
      return badRequestResponse("Only draft or sent enrollments can be accepted");
    }

    if(!existing.agreementSignedAt && (body.consent!==true||typeof body.signer!=="string"||!body.signer.trim()))return badRequestResponse("Customer signature required");
    const source=await prisma.maintenancePlanTemplate.findFirst({where:{id:existing.template.sourceOptionId??existing.templateId,companyId:user.companyId,active:true}});
    if(!source)return badRequestResponse("Plan no longer available");
    if(existing.saleEstimateId && !await prisma.estimate.findFirst({where:{id:existing.saleEstimateId,companyId:user.companyId,status:{in:["APPROVED","CONVERTED"]},signedAt:{not:null}}}))return badRequestResponse("Finish estimate approval before activation");
    const appUrl = getAppBaseUrl(request.nextUrl.origin);
    const cardCheck = await requireCardOnFileOrSetupUrl({
      customerId: existing.customerId,
      companyId: user.companyId,
      appUrl,
      mobileReturn,
      enrollmentId: id,
      successUrl: mobileReturn
        ? undefined
        : `${appUrl}/maintenance-plans/enrollments/${id}?cardSetup=success`,
      cancelUrl: mobileReturn
        ? undefined
        : `${appUrl}/maintenance-plans/enrollments/${id}?cardSetup=cancelled`,
    });

    if (!cardCheck.ok) {
      return NextResponse.json(
        {
          error: cardCheck.error,
          code: cardCheck.code,
          setupUrl: cardCheck.setupUrl || null,
          customerId: existing.customerId,
          enrollmentId: id,
        },
        { status: 409 }
      );
    }

    await prisma.maintenancePlanEnrollment.update({
      where: { id,updatedAt:existing.updatedAt },
      data: {
        agreementSigner:existing.agreementSigner??body.signer?.trim(),agreementSignedAt:existing.agreementSignedAt??new Date(),
        stripeCustomerId: cardCheck.stripeCustomerId,
        stripePaymentMethodId: cardCheck.paymentMethodId,
      },
    });

    let paidInvoice:Parameters<typeof handleInvoicePaid>[0]|undefined;
    if(existing.billingFrequency!=="MULTI_YEAR_UPFRONT"){
      const extras=existing.template.addons.filter(a=>existing.selectedAddonIds.includes(a.id)).reduce((s,a)=>s+Number(a.price),0);
      const synced=await syncTemplateToStripe(existing.templateId,extras);
      const priceId=synced?.priceIds[existing.billingFrequency];
      if(!priceId)return badRequestResponse("Unable to set up recurring payments");
      const end=computeEnrollmentEndDate(existing.startDate,existing.template.durationType,existing.template.durationYears,existing.billingFrequency);
      const subscription=existing.stripeSubscriptionId
        ? await getStripeClient().subscriptions.retrieve(existing.stripeSubscriptionId,{expand:["latest_invoice"]})
        : await createEnrollmentSubscription({
        enrollmentId:id,stripeCustomerId:cardCheck.stripeCustomerId,priceId,paymentMethodId:cardCheck.paymentMethodId,
        start:existing.startDate.getTime()>Date.now()+60000?Math.floor(existing.startDate.getTime()/1000):undefined,
        cancelAt:!existing.autoRenew&&end?Math.floor(end.getTime()/1000):undefined
      });
      if(!["active","trialing"].includes(subscription.status))return badRequestResponse("Subscription is not active");
      if(typeof subscription.latest_invoice==="object"&&subscription.latest_invoice?.status==="paid")paidInvoice=subscription.latest_invoice;
      await prisma.maintenancePlanEnrollment.update({where:{id},data:{stripeSubscriptionId:subscription.id}});
    }
    const enrollment = await activateEnrollment(user.companyId, id);
    if (!enrollment) return NextResponse.json({ error: "Not found" }, { status: 404 });

    if(paidInvoice)await handleInvoicePaid(paidInvoice);
    return NextResponse.json(enrollment);
  } catch(error) {
    if(error instanceof Error&&error.message==="Unauthorized")return unauthorizedResponse();
    return NextResponse.json({error:"Could not confirm activation. Check the saved card and Stripe subscription status."},{status:409});
  }
}
