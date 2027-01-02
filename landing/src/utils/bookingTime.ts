export type Moment = { date: string; time: string };

// El día y la hora de la reserva son los de Bolivia, no los del aparato de quien reserva.
export function boliviaNow(now = new Date()): Moment {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/La_Paz", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, time: `${part("hour")}:${part("minute")}` };
}

export function bookingDateError(date: string, now: Moment): string {
  if (!date) return "";
  if (date < now.date) return "Esa fecha ya pasó. Elige otro día.";
  return new Date(`${date}T12:00:00`).getDay() === 1 ? "Cerramos los lunes. Elige otro día." : "";
}

export function bookingTimeError(date: string, time: string, now: Moment): string {
  if (!time) return "";
  if (time < "16:00" || time > "23:00") return "Elige una hora entre 16:00 y 23:00.";
  return date === now.date && time < now.time ? "Esa hora ya pasó. Elige otra." : "";
}
