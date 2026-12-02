import { DateTime, IANAZone } from 'luxon';

export const isZone = (zone: string) => IANAZone.isValidZone(zone);

export type LocalResolution =
  | { ok: true; utc: Date; local: string }
  | { ok: false; reason: 'invalid' | 'skipped' | 'ambiguous' | 'past'; message: string };

/**
 * Resolves a wall-clock time ("2026-03-08T02:30") in an IANA zone to UTC.
 * Times skipped or repeated by a daylight-saving change are rejected so the agent picks an exact slot.
 */
export function resolveLocal(local: string, zone: string, now = new Date()): LocalResolution {
  const dt = DateTime.fromISO(local, { zone });
  if (!dt.isValid || !isZone(zone)) return { ok: false, reason: 'invalid', message: `"${local}" is not a valid time in ${zone}.` };
  const asked = local.slice(0, 16);
  if (dt.toFormat("yyyy-MM-dd'T'HH:mm") !== asked) {
    return { ok: false, reason: 'skipped', message: `${asked} does not exist in ${zone} because clocks move forward. Pick another time.` };
  }
  const hourEarlier = dt.minus({ hours: 1 }), hourLater = dt.plus({ hours: 1 });
  const twin = [hourEarlier, hourLater].find((o) => o.toFormat("yyyy-MM-dd'T'HH:mm") === asked && o.offset !== dt.offset);
  if (twin) return { ok: false, reason: 'ambiguous', message: `${asked} happens twice in ${zone} because clocks move back. Pick another time.` };
  if (dt.toMillis() <= now.getTime()) return { ok: false, reason: 'past', message: `${asked} has already passed in ${zone}.` };
  return { ok: true, utc: dt.toUTC().toJSDate(), local: asked };
}

export const toLocal = (utc: Date | string, zone: string) =>
  DateTime.fromJSDate(new Date(utc), { zone }).toFormat("yyyy-MM-dd'T'HH:mm");

/** Three default slots: the next three days at 9:00, 12:30 and 18:00 local. */
export function proposeSlots(zone: string, now = new Date()): string[] {
  const base = DateTime.fromJSDate(now, { zone }).startOf('day');
  // Slots 1 to 3 are the launch posts on consecutive days; 4 is the Story on launch day; 5 is the Reel.
  const times = [[9, 0, 1], [12, 30, 2], [18, 0, 3], [9, 30, 1], [17, 0, 2], [11, 0, 4], [11, 0, 5], [11, 0, 6], [11, 0, 7]];
  return times.map(([h, m, d]) => base.plus({ days: d }).set({ hour: h, minute: m }).toFormat("yyyy-MM-dd'T'HH:mm"));
}
