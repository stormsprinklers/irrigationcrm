type Stop = {id:string; latitude:number; longitude:number};
export function miles(a:Omit<Stop,"id">,b:Omit<Stop,"id">) {
  const rad = Math.PI/180;
  const h = Math.sin((b.latitude-a.latitude)*rad/2)**2 +
    Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin((b.longitude-a.longitude)*rad/2)**2;
  return 7918 * Math.asin(Math.sqrt(Math.min(1,h)));
}
// Shortest open path with a fixed first stop. Bound exponential work to 12 stops.
export function routeOrder(stops:Stop[]) {
  if (stops.length < 2 || stops.length>12) throw Error("Choose 2 to 12 stops");
  const memo = new Map<number,{distance:number; next:number}>();
  function best(i:number, remaining:number):{distance:number;next:number} {
    if (!remaining) return {distance:0,next:-1};
    const key = remaining*16+i;
    const saved = memo.get(key);
    if (saved) return saved;
    let result = {distance:Infinity,next:-1};
    for (let j=1;j<stops.length;j++) {
      if (!(remaining & (1<<j))) continue;
      const distance = miles(stops[i],stops[j])+best(j,remaining^(1<<j)).distance;
      if (distance<result.distance) result={distance,next:j};
    }
    memo.set(key,result);
    return result;
  }
  let remaining=(1<<stops.length)-2, i=0;
  const distance = best(i,remaining).distance;
  const order=[stops[0].id];
  while (remaining) {
    i=best(i,remaining).next;
    order.push(stops[i].id);
    remaining ^= 1<<i;
  }
  return {order,straightLineMiles:Math.round(distance*10)/10,
    note:"Suggestion only. Excludes roads, traffic and appointment windows. Confirm individual reschedules in Radar."};
}
