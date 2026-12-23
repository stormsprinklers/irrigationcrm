export function targetCost(hours: number, rate: number | null | undefined, other: number,
  parts: {quantity:number, cost:number | null | undefined}[]) {
  const money = (n:number) => Math.round((n + Number.EPSILON)*100)/100;
  const labor = hours && rate == null ? null : money(hours*(rate ?? 0));
  const materials = parts.some(p => p.quantity && p.cost == null) ? null :
    money(parts.reduce((sum,p)=>sum+p.quantity*(p.cost ?? 0),0));
  return {labor, materials, total: labor == null || materials == null ? null : money(labor+materials+other)};
}
