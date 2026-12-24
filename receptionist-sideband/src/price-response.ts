const small = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = ["","","twenty","thirty","forty","fifty","sixty","seventy","eighty","ninety"];
function pair(n:number):string {
  return n<20 ? small[n] : tens[Math.floor(n/10)] + (n%10 ? " "+small[n%10] : "");
}

function spokenAmount(n:number):string {
  if(n<100) return pair(n);
  if(n>=1000 && n%1000===0) return pair(n/1000)+" thousand";
  const rest=n%100;
  return pair(Math.floor(n/100))+" "+(rest===0 ? "hundred" : (rest<10?"oh ":"")+pair(rest));
}

export function priceInstruction(result:unknown) {
  const response = result as {ok?:boolean;data?:{wording?:string}} | null;
  const wording = response?.data?.wording;
  if (response?.ok === true && typeof wording === "string" && wording.trim()) {
    const spoken=wording.replace(/\$(\d{1,4})\b(?![.,]\d)/g,(_,digits)=>spokenAmount(Number(digits)));
    const next=spoken.includes("?") ? "Stop after the question and wait." :
      'Then ask "Want me to check openings?" unless they declined or only want pricing. If already booking, ask for the next missing detail or check availability. Wait after one question.';
    return `Say the approved wording exactly as written, without adding dollars. ${next} Approved wording: ${spoken}`;
  }
  return "Say only: I can't verify that price right now. Would you like me to flag it for staff review?";
}
