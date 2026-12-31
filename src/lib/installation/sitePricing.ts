import {z} from "zod";

// Shared with the other side of the Radar / Designer installation handoff.
// Rates are dollars per square foot. The minimum is dollars per service.
export const siteKeys = ["grade","soil","sod"] as const;
export type SiteKey = typeof siteKeys[number];
export const siteLabels = {grade:"Grading & site prep",soil:"Topsoil",sod:"Sod"};
const rate = z.number().nonnegative().max(9999999).multipleOf(0.00001);
const costs = z.object({materials:rate,labor:rate,equipment:rate}).strict();
const rule = costs.extend({
  price:rate.positive(),
  minimum:z.number().nonnegative().max(9999999.99).multipleOf(0.01),
});
export const siteRulesSchema = z.object({grade:rule,soil:rule,sod:rule}).strict();
export type SiteRules = z.infer<typeof siteRulesSchema>;
export const defaultSiteRules:SiteRules = {
  grade:{price:2.25,minimum:1000,materials:0,labor:0.255,equipment:1.029},
  soil:{price:1.50,minimum:2000,materials:0.288,labor:0.21,equipment:0.25},
  sod:{price:1.25,minimum:2000,materials:0.473,labor:0.10,equipment:0},
};

export const siteBudgetSchema = costs.extend({sqft:z.number().positive().multipleOf(0.01)});
export type SiteBudget = z.infer<typeof siteBudgetSchema>;

// Extend before rounding. Integer hundredths of a square foot times the
// five-decimal unit rate avoid losing a cent at a half-cent boundary.
export function extendCents(sqft:number, dollars:number) {
  return Math.round(Math.round(sqft*100)*Math.round(dollars*100000)/100000);
}
export function siteCosts(site:SiteBudget) {
  const materials=extendCents(site.sqft,site.materials);
  const labor=extendCents(site.sqft,site.labor);
  const equipment=extendCents(site.sqft,site.equipment);
  return {materials,labor,equipment,total:materials+labor+equipment};
}
export function siteSeconds(site:SiteBudget, hourlyCostCents:number) {
  return extendCents(site.sqft,site.labor)*3600/hourlyCostCents;
}
export function priceSite(rows:readonly {id:string;sqft:number}[],rules:SiteRules) {
  return siteKeys.flatMap(id=>{
    const area = rows.reduce((sum,r)=>r.id===id && r.sqft>0 ? sum+r.sqft : sum,0);
    const sqft=Math.round(area*100)/100;
    if (!sqft) return [];
    const {price,minimum,...rates}=rules[id];
    const site={sqft,...rates};
    const base=extendCents(sqft,price);
    const cents=Math.max(base,Math.round(minimum*100));
    return [{id,site,price,cents,minimumApplied:cents>base,cost:siteCosts(site)}];
  });
}
export type SiteLines = ReturnType<typeof priceSite>;
