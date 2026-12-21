import { format } from "date-fns";
type Shift = {userId:string; userName:string; clockInAt:string; durationHours:number};

export function hoursByEmployee(entries: Shift[]) {
  const people = new Map<string, string>();
  const days = new Map<string, Map<string, number>>();
  const totals = new Map<string, number>();
  for (const entry of entries) {
    people.set(entry.userId, entry.userName);
    const date = format(new Date(entry.clockInAt), "yyyy-MM-dd");
    const day = days.get(date) ?? new Map<string, number>();
    day.set(entry.userId, (day.get(entry.userId) ?? 0) + entry.durationHours);
    days.set(date, day);
    totals.set(entry.userId, (totals.get(entry.userId) ?? 0) + entry.durationHours);
  }
  const columns = [...people].sort((a,b) => a[1].localeCompare(b[1]));
  return { columns, days, totals };
}
