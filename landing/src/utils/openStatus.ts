export function getOpenStatus() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/La_Paz", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const day = parts.find((p) => p.type === "weekday")?.value ?? "";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const isMonday = day === "Mon";
  const current = hour * 60 + minute;
  const open = !isMonday && current >= 16 * 60 && current < 23 * 60;
  if (open) return { open: true, label: "Abierto ahora · cierra a las 23:00" };
  if (isMonday) return { open: false, label: "Cerrado · abre martes a las 16:00" };
  if (current < 16 * 60) return { open: false, label: "Cerrado · abre hoy a las 16:00" };
  return { open: false, label: day === "Sun" ? "Cerrado · abre martes a las 16:00" : "Cerrado · abre mañana a las 16:00" };
}
