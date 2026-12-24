import { prefixOutboundSmsWithCompanyName } from "../inbox/sms-company-prefix";

export function campaignSms(name: string, text: string) {
  const body = /\breply\s+stop\b/i.test(text) ? text : text + "\n\nReply STOP to opt out.";
  return prefixOutboundSmsWithCompanyName(name, body);
}

// US long-code estimate in millionths of a dollar. Carrier rates vary.
export function smsUnits(text: string) {
  const unicode = /[^\x20-\x5f\x61-\x7e\r\n£¥èéùìòÇØøÅåΔΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà€\f]/u.test(text);
  const units = text.length + (unicode ? 0 : (text.match(/[\f^{}\\[\]~|€]/g)?.length ?? 0));
  const segments = !units ? 0 : units <= (unicode ? 70 : 160) ? 1 : Math.ceil(units / (unicode ? 67 : 153));
  return { unicode, segments };
}

export function smsCost(segments: number) {
  return [12800, 14500].map(rate => "$" + (rate * segments / 1e6).toFixed(2)).join(" – ");
}

export const limitMessage = "Marketing SMS must fit 160 characters including company name and STOP instructions.";
export function overBudget(name: string, text: string) {
  return text.length > 160 || campaignSms(name, text).length > 160;
}
