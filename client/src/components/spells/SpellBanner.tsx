import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';
import { useWebSocketUpdates } from '../../hooks/useWebSocketUpdates';
import { useUnits } from '../../contexts/HouseholdPreferencesContext';
import { spellMessage, type SpellBanner as Banner } from '../../lib/spells';
import { SpellIcon } from './SpellIcon';

// Circe Spells on the Kiosk: a slim hearth-gold banner for each spell cast
// ("70% chance of rain tomorrow", "Saturday looks good for the beach…"),
// dismissed for the whole family with its ×. Subtle on purpose: one content
// glass card a little more lit than the others, nothing that blinks. It shows
// nothing at all when no spell is cast, hides during the night quiet hours,
// and turns solid with ?transparency=reduced like every glass card.

const SHOWN = 2;
const REFRESH_MS = 5 * 60_000;

export const SpellBanner: React.FC<{ className?: string; quiet?: boolean }> = ({ className, quiet = false }) => {
    const { t } = useTranslation('spells');
    const units = useUnits();
    const [banners, setBanners] = useState<Banner[]>([]);
    const [now, setNow] = useState(() => Date.now());

    const load = useCallback(async () => {
        try {
            const res = await api.get<{ success: boolean; data: Banner[] }>('/api/spells/banners');
            setBanners(Array.isArray(res?.data) ? res.data : []);
        } catch {
            // The wall stays quiet rather than show an error.
            setBanners([]);
        }
    }, []);

    useEffect(() => {
        void load();
        const id = window.setInterval(() => { void load(); setNow(Date.now()); }, REFRESH_MS);
        return () => window.clearInterval(id);
    }, [load]);
    useWebSocketUpdates('spells', () => void load());

    // A test banner lasts ten minutes: drop it on time even between refreshes.
    useEffect(() => {
        const next = banners.map((b) => new Date(b.expiresAt).getTime()).filter((at) => at > Date.now()).sort((a, b) => a - b)[0];
        if (!next) return undefined;
        const id = window.setTimeout(() => setNow(Date.now()), Math.min(next - Date.now() + 500, 2_147_000_000));
        return () => window.clearTimeout(id);
    }, [banners]);

    const dismiss = (banner: Banner) => {
        setBanners((list) => list.filter((b) => b.id !== banner.id));
        api.post(`/api/spells/banners/${banner.id}/dismiss`, {}).catch(() => void load());
    };

    // Night quiet hours hold the real banners back; a test someone just asked
    // for ("Test Rule Now") still shows.
    const live = banners.filter((b) => b.showBanner && new Date(b.expiresAt).getTime() > now && (!quiet || b.isTest));
    if (live.length === 0) return null;

    return (
        <div className={cn('flex flex-col gap-3', className)} role="status" aria-live="polite">
            {live.slice(0, SHOWN).map((banner) => (
                <section
                    key={banner.id}
                    aria-label={banner.ruleName}
                    className="spell-banner glass-card flex items-center gap-4 py-3 pl-6 pr-3"
                >
                    <SpellIcon trigger={banner.triggerType} className="h-8 w-8" />
                    <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                            <span className="font-serif text-h2 font-semibold leading-tight text-hearth">{banner.ruleName}</span>
                            {banner.isTest && (
                                <span className="rounded-full border border-hearth/40 px-2 py-0.5 text-micro font-semibold uppercase tracking-[0.14em] text-hearth">
                                    {banner.details.matched ? t('banner.test') : t('banner.testNotNow')}
                                </span>
                            )}
                        </p>
                        <p className="mt-0.5 text-body text-foreground">{spellMessage(banner.triggerType, banner.day, banner.details, t, units)}</p>
                    </div>
                    <button
                        type="button"
                        onClick={() => dismiss(banner)}
                        aria-label={t('banner.dismiss')}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground active:bg-surface-2 focus-circe-gold"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </section>
            ))}
            {live.length > SHOWN && (
                <p className="px-2 text-caption text-muted-foreground">{t('banner.more', { count: live.length - SHOWN })}</p>
            )}
        </div>
    );
};

export default SpellBanner;
