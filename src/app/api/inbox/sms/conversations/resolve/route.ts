import { fieldHistoryWindow } from "@/lib/field/access";
import { NextRequest, NextResponse } from "next/server";
import { Channel, Scope } from "@prisma/client";
import {
  badRequestResponse,
  forbiddenResponse,
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import { normalizePhone } from "@/lib/inbox/contacts";
import { prisma } from "@/lib/prisma";
import {
  canAccessFieldCustomerComms,
  FIELD_CUSTOMER_COMMS_FORBIDDEN,
} from "@/lib/field/access";
import { findCustomerByPhone } from "@/lib/inbox/customer-lookup";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const customerId = request.nextUrl.searchParams.get("customerId");
    const phoneParam = request.nextUrl.searchParams.get("phone");
    const conversationId = request.nextUrl.searchParams.get("conversationId");

    const or: Array<{ id: string } | { customerId: string } | { participantPhone: string }> = [];
    if (conversationId) or.push({ id: conversationId });
    if (customerId) or.push({ customerId });
    if (phoneParam) or.push({ participantPhone: normalizePhone(phoneParam) });

    if (or.length === 0) {
      return badRequestResponse("conversationId, customerId, or phone is required");
    }

    if (customerId && !(await canAccessFieldCustomerComms(user, customerId))) {
      return forbiddenResponse(FIELD_CUSTOMER_COMMS_FORBIDDEN);
    }
    if (!customerId && phoneParam) {
      const matched = await findCustomerByPhone(user.companyId, normalizePhone(phoneParam));
      if (!(await canAccessFieldCustomerComms(user, matched?.id))) {
        return forbiddenResponse(FIELD_CUSTOMER_COMMS_FORBIDDEN);
      }
    }

    const conversation = await prisma.conversation.findFirst({
      where: {
        companyId: user.companyId,
        channel: Channel.SMS,
        scope: Scope.EXTERNAL,
        OR: or,
      },
      orderBy: { lastMessageAt: "desc" },
      include: {
        customer: { select: { id: true, name: true, phone: true, email: true } },
        messages: { where: { sentAt: fieldHistoryWindow(user) }, orderBy: { sentAt: "desc" }, take: 1 },
      },
    });

    if (conversation && !(await canAccessFieldCustomerComms(user, conversation.customerId))) {
      return forbiddenResponse(FIELD_CUSTOMER_COMMS_FORBIDDEN);
    }

    return NextResponse.json({ conversation });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    return NextResponse.json({ error: "Failed to resolve conversation" }, { status: 500 });
  }
}
