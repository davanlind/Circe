import type { Day, Locale } from 'date-fns';
import { enUS, fr, es, ca, de, it, ja, ptBR, nl, ru, zhCN } from 'date-fns/locale';
import i18n from './index';

// date-fns locales for the languages we may ship. Adding a new app language
// only needs an extra entry here (falls back to English otherwise).
const DATE_LOCALES: Record<string, Locale> = { en: enUS, fr, es, ca, de, it, ja, pt: ptBR, nl, ru, zh: zhCN };
// BCP-47 tags for Intl.* — falls back to the bare language code.
const INTL_TAGS: Record<string, string> = { pt: 'pt-BR', en: 'en-US', fr: 'fr-FR', ru: 'ru-RU', zh: 'zh-CN', es: 'es-ES', ca: 'ca-ES', de: 'de-DE', ja: 'ja-JP' };

const lang = () => (i18n.language || 'en').split('-')[0];

// The date patterns written in the pages put the day before the month ("23 Nov").
// Chinese and Japanese write the year, then the month, then the day ("11月23日").
const YEAR_MONTH_DAY: Record<string, string> = {
    'd MMM': 'M月d日',
    'dd MMM': 'M月d日',
    'd MMM yyyy': 'yyyy年M月d日',
    'dd MMM yyyy': 'yyyy年M月d日',
    'dd MMMM yyyy': 'yyyy年M月d日',
    'EEEE d': 'd日 EEEE',
    'EEEE d MMMM': 'M月d日 EEEE',
    'EEEE dd MMM': 'M月d日 EEEE',
    'EEE dd MMM': 'M月d日 EEE',
    'MMMM yyyy': 'yyyy年M月',
    'dd/MM': 'M/d',
};

// The same patterns for a household that writes the month first (11/23/2026,
// "Nov 23, 2026") or the year first (2026-11-23). Settings > Household units.
const MONTH_FIRST: Record<string, string> = {
    'd MMM': 'MMM d',
    'dd MMM': 'MMM dd',
    'd MMM yyyy': 'MMM d, yyyy',
    'dd MMM yyyy': 'MMM dd, yyyy',
    'dd MMMM yyyy': 'MMMM dd, yyyy',
    'EEEE d MMMM': 'EEEE, MMMM d',
    'EEEE dd MMM': 'EEEE, MMM dd',
    'EEE dd MMM': 'EEE, MMM dd',
    'dd/MM': 'MM/dd',
};
const YEAR_FIRST: Record<string, string> = {
    ...MONTH_FIRST,
    'd MMM yyyy': 'yyyy-MM-dd',
    'dd MMM yyyy': 'yyyy-MM-dd',
    'dd MMMM yyyy': 'yyyy-MM-dd',
    'dd/MM': 'MM-dd',
};

type HouseholdClock = '12h' | '24h';
type HouseholdDateOrder = 'DMY' | 'MDY' | 'YMD';
let householdClock: HouseholdClock | null = null;
let householdDateOrder: HouseholdDateOrder | null = null;

/**
 * The family's clock (12 or 24 hours) and date order, from its household
 * preferences (lib/units.ts setActiveUnits). Until they are known, times and
 * dates follow the reader's language and region as before.
 */
export function applyClockAndDate(clock: HouseholdClock | null, dateOrder: HouseholdDateOrder | null): void {
    householdClock = clock;
    householdDateOrder = dateOrder;
}

/** `hour12` for Intl.DateTimeFormat when the family chose a clock. */
export function hourCycle(): { hour12?: boolean } {
    return householdClock ? { hour12: householdClock === '12h' } : {};
}

/**
 * A date-fns pattern of the pages, in the order of the active language
 * (Chinese and Japanese write the year first), otherwise in the household's
 * date order (the pages are written day first).
 */
export function datePattern(pattern: string): string {
    const active = lang();
    if (active === 'ja' || active === 'zh') return YEAR_MONTH_DAY[pattern] ?? pattern;
    if (householdDateOrder === 'MDY') return MONTH_FIRST[pattern] ?? pattern;
    if (householdDateOrder === 'YMD') return YEAR_FIRST[pattern] ?? pattern;
    return pattern;
}

/** date-fns locale matching the active UI language. */
export function dateLocale(): Locale {
    return DATE_LOCALES[lang()] || enUS;
}

let accountWeekStartDay: number | null = null;

/**
 * Keep the member's week-start choice available to date helpers without
 * coupling every call site to AuthContext. ISO numbering, null = automatic.
 */
export function applyRegionalPreferences(weekStartDay?: number | null): void {
    accountWeekStartDay = Number.isInteger(weekStartDay) && Number(weekStartDay) >= 1 && Number(weekStartDay) <= 7
        ? Number(weekStartDay)
        : null;
}

/**
 * BCP-47 tag for Intl.*: the browser's own regional variant when it matches the
 * active UI language (en-GB rather than en-US, fr-CA rather than fr-FR), the
 * language default otherwise.
 */
export function intlLocale(): string {
    const active = lang();
    if (typeof navigator !== 'undefined') {
        const detected = (navigator.languages || [navigator.language]).find(
            (candidate) => candidate?.split('-')[0].toLowerCase() === active.toLowerCase()
        );
        if (detected) return detected;
    }
    return INTL_TAGS[active] || active;
}

const isoToDateFns = (isoDay: number): Day => (isoDay === 7 ? 0 : isoDay) as Day;
const dateFnsToIso = (day: Day): number => (day === 0 ? 7 : day);

/**
 * First visible day of the week (date-fns numbering, Sunday = 0). The member's
 * explicit choice wins; automatic follows the regional week data the browser
 * knows (Monday in France, Sunday in the US), then the date-fns locale.
 */
export function weekStartsOn(): Day {
    if (accountWeekStartDay !== null) return isoToDateFns(accountWeekStartDay);
    try {
        const LocaleCtor = (Intl as unknown as {
            Locale?: new (tag: string) => { getWeekInfo?: () => { firstDay?: number }; weekInfo?: { firstDay?: number } };
        }).Locale;
        if (LocaleCtor) {
            const locale = new LocaleCtor(intlLocale());
            const firstDay = Number((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay);
            if (Number.isInteger(firstDay) && firstDay >= 1 && firstDay <= 7) return isoToDateFns(firstDay);
        }
    } catch {
        // Fall through to the date-fns locale default.
    }
    return (dateLocale().options?.weekStartsOn ?? 1) as Day;
}

/** ISO weekday (Monday = 1 ... Sunday = 7) shown at a given offset of the visible week. */
export function isoWeekdayAtOffset(offset: number): number {
    return ((dateFnsToIso(weekStartsOn()) - 1 + offset) % 7) + 1;
}

/** Offset (0 ... 6) of an ISO weekday from the visible week start. */
export function offsetForIsoWeekday(isoDay: number): number {
    return (isoDay - dateFnsToIso(weekStartsOn()) + 7) % 7;
}

/** Reorder a Monday-first array (ISO order) to start on the visible first day. */
export function orderIsoWeekdays<T>(values: readonly T[]): T[] {
    const start = dateFnsToIso(weekStartsOn()) - 1;
    return [...values.slice(start), ...values.slice(0, start)];
}

/**
 * A clock time the way the member's region writes it: "14:30" in France,
 * "2:30 PM" in the US, "14.30" in Finland. Every screen goes through here,
 * so an appointment and a planning entry never show two different styles
 * side by side (issue #120). Accepts a Date, a naive local datetime string
 * ("2026-10-21T14:30:00") or a bare "HH:mm[:ss]" as the planning stores it.
 */
export function formatTime(value: Date | string | null | undefined): string {
    if (value === null || value === undefined || value === '') return '';
    let date: Date;
    if (value instanceof Date) {
        date = value;
    } else if (/^\d{1,2}:\d{2}/.test(value)) {
        const [hours, minutes] = value.split(':').map(Number);
        date = new Date(2000, 0, 1, hours, minutes);
    } else {
        date = new Date(value);
    }
    if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value.slice(0, 5) : '';
    return new Intl.DateTimeFormat(intlLocale(), { hour: 'numeric', minute: '2-digit', ...hourCycle() }).format(date);
}

/** An hour alone ("3 PM", "15"), on the household's clock: the Kiosk's forecast. */
export function formatHour(value: Date): string {
    return new Intl.DateTimeFormat(intlLocale(), { hour: 'numeric', ...hourCycle() }).format(value);
}

/** Date and time together, in the member's language and region ("21 Oct 2026, 2:30 PM"). */
export function formatDateTime(value: Date | string, dateStyle: 'short' | 'medium' | 'long' = 'medium'): string {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value : '';
    return new Intl.DateTimeFormat(intlLocale(), { dateStyle, timeStyle: 'short', ...hourCycle() }).format(date);
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(intlLocale(), options).format(value);
}
