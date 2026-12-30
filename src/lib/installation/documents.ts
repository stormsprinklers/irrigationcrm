import { installationCompany } from "@/lib/installation/company";
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import path from "node:path";
import type { Prisma } from "@prisma/client";
import {prisma} from "@/lib/prisma";

export const guide=()=>readFile(path.join(process.cwd(),"assets","installation","15-questions.pdf"));
export const revision=async()=>createHash("sha256").update(await guide()).digest("hex");
export async function insurance(db:Prisma.TransactionClient=prisma){
  const [file]=await db.$queryRaw<{blob_url:string;expires:string;guide_hash:string;current:boolean}[]>`
    SELECT blob_url, expires::text, guide_hash, expires > (now() AT TIME ZONE 'America/Denver')::date AS current
    FROM radar_installation_insurance WHERE company_id=${installationCompany()}`;
  if(!file) return;
  return {...file,approved:file.guide_hash===await revision()};
}
