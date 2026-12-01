import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { intlLocale, formatTime as formatClockTime } from '../i18n/format';
import { activeUnits, formatMoney } from './units';

export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

export function formatDate(date: Date | string): string {
    const d = typeof date === 'string' ? new Date(date) : date;
    return d.toLocaleDateString(intlLocale(), {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
    });
}

export function formatTime(date: Date | string): string {
    return formatClockTime(date);
}

/**
 * An amount of money in the household's currency and symbol style (Settings >
 * Household units, lib/units.ts); `currency` names another currency explicitly.
 */
export function formatCurrency(amount: number, currency?: string): string {
    const units = activeUnits();
    return formatMoney(amount, units, (currency || units.currency).toUpperCase());
}
