export function priceInstruction(result:unknown) {
  const response = result as {ok?:boolean;data?:{wording?:string}} | null;
  const wording = response?.data?.wording;
  if (response?.ok === true && typeof wording === "string" && wording.trim()) {
    return `Read exactly this approved response, without additions, then wait: ${wording}`;
  }
  return "Say only: I can't verify that price right now. Would you like me to flag it for staff review?";
}
