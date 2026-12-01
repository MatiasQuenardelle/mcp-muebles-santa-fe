// Horas y textos compartidos por Seguimientos. Portado de zapia-cloudflare
// (src/lib/recontact-core.ts y phone-display.ts), solo lo que usan el análisis y
// el asesor. Sin base ni red: se prueba con `npm test`.

/** La ventana de 24 h de WhatsApp para mensajes libres. */
export const WINDOW_MS = 24 * 60 * 60 * 1000;

/** Horario de MCP para escribirle a un cliente, en hora de Santa Fe. */
export const HORARIO_MCP: BusinessHours = {
  timeZone: 'America/Argentina/Buenos_Aires',
  startHour: 9,
  endHour: 20,
};

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export function zonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}

/** The UTC instant at which the wall clock in `timeZone` reads the given time. */
export function zonedTimeToUtc(parts: ZonedParts, timeZone: string): Date {
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  // Two passes settle DST edges: guess, measure the zone's offset there, fix.
  let guess = asUtc;
  for (let i = 0; i < 2; i++) {
    const seen = zonedParts(new Date(guess), timeZone);
    const seenAsUtc = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute);
    guess += asUtc - seenAsUtc;
  }
  return new Date(guess);
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export interface BusinessHours {
  timeZone: string;
  /** Local hour the business starts answering, 0-23. */
  startHour: number;
  /** Local hour it stops, 1-24, greater than startHour. */
  endHour: number;
}

export function isWithinBusinessHours(date: Date, hours: BusinessHours): boolean {
  const { hour } = zonedParts(date, hours.timeZone);
  return hour >= hours.startHour && hour < hours.endHour;
}

export function formatLocal(date: Date, timeZone: string): string {
  return date.toLocaleString("es-AR", {
    timeZone,
    weekday: "long",
    day: "2-digit",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** "YYYY-MM-DDTHH:MM" wall-clock time in the zone — the format the AI reads and writes. */
export function toLocalIso(date: Date, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

export function parseLocalIso(value: string, timeZone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute] = match.map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  return zonedTimeToUtc({ year, month, day, hour, minute }, timeZone);
}


// Tool names from the Kapso agent prompt mean nothing here and must never leak
// into a message (see tasks/lessons.md on prompt injection).
const TOOL_NAMES_SOURCE =
  "\\b(complete_task|handoff_to_human|enter_waiting|send_notification_to_user|get_whatsapp_context|get_current_datetime|save_variable|get_variable)\\b";
export const mentionsToolName = (text: string) => new RegExp(TOOL_NAMES_SOURCE).test(text);

// Tope contra un prompt desbocado.
const BUSINESS_PROMPT_MAX_CHARS = 20_000;

export function sanitizeBusinessPrompt(prompt: string): string {
  return prompt
    .split("\n")
    .filter((line) => !mentionsToolName(line))
    .join("\n")
    .slice(0, BUSINESS_PROMPT_MAX_CHARS);
}



/** "543413249654" → "5493413249654". Anything that isn't a 9-less Argentine number stays as is. */
export function whatsappNumber(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return /^54[1-8]\d{9}$/.test(digits) ? `549${digits.slice(2)}` : digits;
}

/** "543413249654" → "+54 9 3413249654", the 10 digits kept together so they're easy to search. */
export function displayPhone(phone: string): string {
  const digits = whatsappNumber(phone);
  return /^549\d{10}$/.test(digits) ? `+54 9 ${digits.slice(3)}` : `+${digits}`;
}
