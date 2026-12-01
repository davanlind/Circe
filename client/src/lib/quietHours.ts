import type { KioskQuietHours } from '@openfamily/shared';

/** "23:00" → 1380 minutes after midnight; null for anything else. */
const minutesOf = (clock: string): number | null => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(clock);
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
};

/**
 * Whether the Kiosk is inside its night quiet hours at `now` (its own clock:
 * the wall display lives where the family does). An end earlier than the
 * start runs past midnight (23:00 to 06:30); equal times mean never.
 */
export const isQuietTime = (quiet: KioskQuietHours, now: Date = new Date()): boolean => {
    if (!quiet.enabled) return false;
    const start = minutesOf(quiet.start);
    const end = minutesOf(quiet.end);
    if (start === null || end === null || start === end) return false;
    const current = now.getHours() * 60 + now.getMinutes();
    return start < end ? current >= start && current < end : current >= start || current < end;
};

/** A clock time "HH:mm" as a Date today, to format it on the household's clock. */
export const clockToday = (clock: string): Date => {
    const minutes = minutesOf(clock) ?? 0;
    const date = new Date();
    date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    return date;
};
