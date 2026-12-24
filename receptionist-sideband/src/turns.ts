export function callerAudio(pilot:boolean){
  return {
    ...(pilot ? {noise_reduction:{type:"near_field"}} : {}),
    turn_detection:{
      type:"server_vad",
      // Raise the onset threshold while retaining the start of short answers.
      threshold:pilot ? 0.70 : 0.60,
      prefix_padding_ms:pilot ? 400 : 300,
      silence_duration_ms:850,
      interrupt_response:true,
      create_response:!pilot,
    },
  };
}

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
