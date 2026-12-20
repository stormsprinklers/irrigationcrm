import { hasStormAiAccess } from "@/lib/storm-ai/access";
import { getSessionUser } from "@/lib/api-auth";
import { notFound } from "next/navigation";
export default async function StormAiLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!hasStormAiAccess((await getSessionUser())?.role)) notFound();
  return (
    <div className="absolute inset-0 flex flex-col overflow-hidden">{children}</div>
  );
}
