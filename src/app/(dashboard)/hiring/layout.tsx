import {hiringScope} from "@/lib/hiring/access";
import {requireSessionUser} from "@/lib/api-auth";
import { redirect } from "next/navigation";
import { hiringSidebar } from "@/config/navigation";
import { ModuleLayout } from "@/components/layout/ModuleLayout";
import { auth } from "@/lib/auth";


export default async function HiringLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user || !await hiringScope(await requireSessionUser())) {
    redirect("/home");
  }

  return (
    <ModuleLayout title="Hiring" sections={session.user.role==="ADMIN"?hiringSidebar:hiringSidebar.map(section=>({...section,items:section.items.filter(item=>item.href!=="/hiring/setup")}))}>
      {children}
    </ModuleLayout>
  );
}
