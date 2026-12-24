// In the private pilot, wait for completed speech recognition before allowing
// a response. Short sign-offs during pauses must never advance a booking.
export class PilotTurns {
  private latest = "";
  private consumed = new Set<string>();
  private generation = 0;

  started(id:string) {
    this.latest=id;
    this.generation++;
  }
  accept(id:string, text:string) {
    if (!id || this.consumed.has(id) || (this.latest && id!==this.latest)) return false;
    this.consumed.add(id);
    const words=text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
    return Boolean(words) && !/^(bye|bye bye|goodbye|um|uh|you|silence|music|background noise)$/.test(words);
  }
  get turn(){return this.generation;}
}
