import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/api-auth";
import { galleryVisitScope } from "@/lib/gallery/access";
import { prisma } from "@/lib/prisma";
import { JobGallery } from "@/components/visits/JobGallery";

export const dynamic = "force-dynamic";

export default async function GalleryPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const person = { id: true, name: true } as const;
  const [company, visits] = await Promise.all([
    prisma.company.findUniqueOrThrow({
      where: { id: user.companyId }, select: { timezone: true },
    }),
    prisma.visit.findMany({
      where: { ...await galleryVisitScope(user), attachments: { some: {} } },
      orderBy: [{ startAt: "desc" }, { id: "asc" }],
      select: {
        id: true, title: true, city: true, startAt: true,
        property: { select: { city: true } },
        customer: { select: person },
        assignedUser: { select: person },
        additionalAssignees: { select: { user: { select: person } } },
        attachments: {
          select: { id: true, fileName: true, mimeType: true },
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        },
      },
    }),
  ]);
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: company.timezone || "America/Denver", year: "numeric", month: "2-digit", day: "2-digit",
  });
  return <JobGallery visits={visits.map(v => ({
    id: v.id, title: v.title, date: date.format(v.startAt), customer: v.customer,
    city: v.city?.trim() || v.property?.city?.trim() || "",
    technicians: [...(v.assignedUser ? [v.assignedUser] : []), ...v.additionalAssignees.map(a => a.user)],
    attachments: v.attachments,
  }))} />;
}
