import catalog from "./installation-services.json";
import { z } from "zod";

const cents = z.number().int().min(1).max(999999999);
export const launchSchema = z.object({
  estimateId: z.string().min(1).max(128),
  optionId: z.string().min(1).max(128).optional()
}).strict();
export const packageSchema = z.object({
  zones: z.number().int().min(1).max(9999),
  total: cents,
  services: z.array(z.object({
    code: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/),
    cents,
  }).strict()).min(1).max(10),
}).strict().superRefine((value,ctx) => {
  const keys = value.services.map(s=>catalog[s.code as keyof typeof catalog]?.[0]);
  if (value.services.some(s=>!Object.prototype.hasOwnProperty.call(catalog,s.code)) || !keys.includes(catalog.system[0]) || (keys.includes(catalog.culinary[0]) && keys.includes(catalog.stop[0])) || new Set(keys).size !== keys.length ||
      value.services.reduce((sum,s)=>sum+s.cents,0) !== value.total)
    ctx.addIssue({code:"custom",message:"Installation services do not balance."});
});
export function isDesignSheet(data: Buffer) {
  // jsPDF sets the initial zoom to fit the page width. No executable open actions.
  const pdf=data.toString("latin1").replace("/OpenAction [3 0 R /FitH null]","");
  return pdf.startsWith("%PDF-") && pdf.trimEnd().endsWith("%%EOF") &&
    pdf.match(/\/Type\s*\/Page\b/g)?.length===1 && !/\/(?:JavaScript|JS|Launch|OpenAction|EmbeddedFile|RichMedia|XFA)\b/i.test(pdf);
}
export type Installation = z.infer<typeof packageSchema>;
export const roles = ["ADMIN","MANAGER","CSR","SALES","TECH","INSTALLER"];
export function canImport(estimate: {status:string; signedAt:unknown; approvedAt:unknown;
  signatureBlobUrl:unknown; sentAt:unknown}, option:{declinedAt:unknown}) {
  return estimate.status === "DRAFT" && !estimate.signedAt && !estimate.approvedAt &&
    !estimate.signatureBlobUrl && !estimate.sentAt && !option.declinedAt;
}
