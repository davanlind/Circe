import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, MonitorPlay, MoonStar } from 'lucide-react';
import type { KioskCard, KioskQuietHours } from '@openfamily/shared';
import { Button, Card, CardContent, useToast } from '../ui';
import { useAuth } from '../../contexts/AuthContext';
import { useHouseholdPreferences } from '../../contexts/HouseholdPreferencesContext';
import { formatTime } from '../../i18n/format';
import { clockToday, isQuietTime } from '../../lib/quietHours';
import { RangeField, SwitchRow } from './SettingsControls';

const CARD_ORDER: readonly KioskCard[] = ['briefing', 'schedule', 'meals', 'whereabouts', 'tasks', 'shopping', 'notes', 'pinnedNotes', 'routines', 'restock', 'spells', 'smartHome'];

/**
 * Settings card for the wall Kiosk, family-wide: which dashboard cards it
 * shows (hidden ones collapse and the rest reflow), and its night quiet
 * hours (dimmed, optionally without the flyover glow and pop-ups). Switches
 * save at once; the dim slider and the times save when they settle.
 */
const KioskPreferencesCard: React.FC<{ isParent: boolean }> = ({ isParent }) => {
    const { t } = useTranslation(['household', 'kiosk', 'notes', 'restock', 'spells', 'smartHome', 'briefing']);
    const { isModuleEnabled } = useAuth();
    const { preferences, save } = useHouseholdPreferences();
    const { showToast } = useToast();
    const { cards, quietHours } = preferences.kiosk;
    const disabled = !isParent;

    // The quiet hours being edited, saved half a second after the last change.
    const [quiet, setQuiet] = useState<KioskQuietHours>(quietHours);
    const pending = useRef<Partial<KioskQuietHours>>({});
    const timer = useRef(0);
    useEffect(() => {
        if (Object.keys(pending.current).length === 0) setQuiet(quietHours);
    }, [quietHours]);
    useEffect(() => () => window.clearTimeout(timer.current), []);

    const fail = () => showToast({ title: t('household:saveError') });

    const toggleCard = (card: KioskCard, shown: boolean) => {
        save({ kiosk: { cards: { [card]: shown } } }).catch(fail);
    };

    const changeQuiet = (update: Partial<KioskQuietHours>, at = 500) => {
        setQuiet((current) => ({ ...current, ...update }));
        pending.current = { ...pending.current, ...update };
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
            const sending = pending.current;
            pending.current = {};
            save({ kiosk: { quietHours: sending } }).catch(fail);
        }, at);
    };

    const cardsShown = CARD_ORDER.filter((card) => (card === 'notes' ? isModuleEnabled('notes') : card === 'restock' ? isModuleEnabled('pantry') : true));
    const label = (card: KioskCard) => (card === 'notes' ? t('notes:title')
        : card === 'restock' ? t('restock:kiosk.title')
            : card === 'spells' ? t('spells:kioskCard')
                : card === 'smartHome' ? t('smartHome:kiosk.title')
                    : card === 'briefing' ? t('briefing:title')
                        : t(`household:kiosk.cards.${card}`));
    const quietNow = isQuietTime(quiet);

    return (
        <Card>
            <CardContent className="p-6">
                <div className="flex items-start gap-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-primary-soft text-primary">
                        <MonitorPlay className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                        <h3 className="text-caption font-semibold text-foreground">{t('kiosk:settings.title')}</h3>
                        <p className="mt-1 text-micro text-muted-foreground">{t('kiosk:settings.subtitle')}</p>
                        <Link to="/kiosk">
                            <Button variant="secondary" size="sm" className="mt-3">
                                <MonitorPlay className="mr-2 h-4 w-4" />
                                {t('kiosk:settings.open')}
                            </Button>
                        </Link>
                        {!isParent && (
                            <p className="mt-3 flex items-center gap-1 text-micro text-muted-foreground">
                                <AlertCircle className="h-4 w-4 shrink-0" />
                                {t('household:parentOnly')}
                            </p>
                        )}

                        {/* Cards on the Kiosk */}
                        <p className="mt-5 text-micro font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t('household:kiosk.cardsTitle')}</p>
                        <p className="mt-1 text-micro text-muted-foreground">{t('household:kiosk.cardsHint')}</p>
                        <div className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                            {cardsShown.map((card) => (
                                <SwitchRow
                                    key={card}
                                    label={label(card)}
                                    checked={cards[card]}
                                    disabled={disabled}
                                    onChange={(shown) => toggleCard(card, shown)}
                                />
                            ))}
                        </div>

                        {/* Night quiet hours */}
                        <div className="mt-6 border-t border-border pt-5">
                            <div className="flex items-center gap-2">
                                <MoonStar className="h-4 w-4 text-hearth" aria-hidden="true" />
                                <p className="text-micro font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t('household:quiet.title')}</p>
                                {quietNow && (
                                    <span className="rounded-full border border-hearth/40 bg-hearth/10 px-2 py-0.5 text-micro font-semibold text-hearth">
                                        {t('household:quiet.now')}
                                    </span>
                                )}
                            </div>
                            <div className="mt-3 space-y-4">
                                <SwitchRow
                                    label={t('household:quiet.enabled')}
                                    hint={t('household:quiet.enabledHint')}
                                    checked={quiet.enabled}
                                    disabled={disabled}
                                    onChange={(enabled) => changeQuiet({ enabled }, 0)}
                                />
                                {quiet.enabled && (
                                    <>
                                        <div className="grid grid-cols-2 gap-3">
                                            {(['start', 'end'] as const).map((edge) => (
                                                <label key={edge} className="block">
                                                    <span className="mb-1.5 block text-caption font-medium text-foreground">{t(`household:quiet.${edge}`)}</span>
                                                    <input
                                                        type="time"
                                                        value={quiet[edge]}
                                                        disabled={disabled}
                                                        onChange={(event) => {
                                                            if (/^\d{2}:\d{2}$/.test(event.target.value)) changeQuiet({ [edge]: event.target.value }, 900);
                                                        }}
                                                        className="input-nexus w-full tabular-nums"
                                                    />
                                                    <span className="mt-1 block text-micro text-muted-foreground">{formatTime(clockToday(quiet[edge]))}</span>
                                                </label>
                                            ))}
                                        </div>
                                        <RangeField
                                            id="kiosk-quiet-dim"
                                            label={t('household:quiet.dim')}
                                            value={quiet.dimLevel}
                                            min={0}
                                            max={0.9}
                                            step={0.05}
                                            display={`${Math.round(quiet.dimLevel * 100)}%`}
                                            disabled={disabled}
                                            onChange={(dimLevel) => changeQuiet({ dimLevel })}
                                        />
                                        <SwitchRow
                                            label={t('household:quiet.pauseFlyover')}
                                            hint={t('household:quiet.pauseFlyoverHint')}
                                            checked={quiet.pauseFlyover}
                                            disabled={disabled}
                                            onChange={(pauseFlyover) => changeQuiet({ pauseFlyover }, 0)}
                                        />
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </CardContent>
        </Card>
    );
};

export default KioskPreferencesCard;
