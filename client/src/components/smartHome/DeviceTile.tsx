import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Minus, Plus } from 'lucide-react';
import type { SmartHomeCommand, SmartHomeEntity } from '@openfamily/shared';
import { useUnits } from '../../contexts/HouseholdPreferencesContext';
import { displayName, isGlowing } from '../../lib/smartHomeState';
import { cn } from '../../lib/utils';
import { deviceIcon, formatClimate, stateText } from './deviceLook';

export interface TileProps {
    entity: SmartHomeEntity;
    /** Home Assistant is there to hear it. */
    ready: boolean;
    /** Inside a card that is already glass (the Kiosk). */
    inset: boolean;
    send: (command: SmartHomeCommand) => Promise<void>;
}

const shell = (inset: boolean, className?: string) => cn('smart-tile', !inset && 'glass-card', className);

// ── Brightness ───────────────────────────────────────────────────────────────

const BRIGHTNESS_EVERY_MS = 220;

/**
 * Follows the finger at once, and the light a few times a second: never faster
 * than the house answers, and always with the last value where it stopped.
 */
const BrightnessSlider: React.FC<{
    label: string;
    value: number | null;
    disabled: boolean;
    onChange: (percent: number) => Promise<void>;
}> = ({ label, value, disabled, onChange }) => {
    // Shown instead of the light's own value until the last wish is on its way.
    const [held, setHeld] = useState<number | null>(null);
    const pressed = useRef(false);
    const wanted = useRef<number | null>(null);
    const sending = useRef(false);
    const lastSent = useRef(0);
    const timer = useRef(0);
    const change = useRef(onChange);
    change.current = onChange;

    const pump = useCallback(() => {
        window.clearTimeout(timer.current);
        if (sending.current || wanted.current === null) return;
        const wait = lastSent.current + BRIGHTNESS_EVERY_MS - Date.now();
        if (wait > 0) {
            timer.current = window.setTimeout(pump, wait);
            return;
        }
        const next = wanted.current;
        wanted.current = null;
        sending.current = true;
        lastSent.current = Date.now();
        // A failure has its own message, and puts the tile back.
        void change.current(next).catch(() => {
            wanted.current = null;
            if (!pressed.current) setHeld(null);
        }).finally(() => {
            sending.current = false;
            pump();
        });
        if (!pressed.current) setHeld(null);
    }, []);
    useEffect(() => () => window.clearTimeout(timer.current), []);

    const shown = held ?? value ?? 0;
    const letGo = () => {
        pressed.current = false;
        if (wanted.current === null) setHeld(null);
    };
    return (
        <input
            type="range"
            min={1}
            max={100}
            step={1}
            value={Math.max(1, shown)}
            disabled={disabled}
            aria-label={label}
            aria-valuetext={`${Math.round(shown)}%`}
            className="smart-slider"
            style={{ '--fill': `${shown}%` } as React.CSSProperties}
            onChange={(event) => {
                const next = Number(event.target.value);
                setHeld(next);
                wanted.current = next;
                pump();
            }}
            onPointerDown={() => { pressed.current = true; }}
            onPointerUp={letGo}
            onPointerCancel={letGo}
            onBlur={letGo}
        />
    );
};

// ── Lights and switches ──────────────────────────────────────────────────────

export const SwitchTile: React.FC<TileProps> = ({ entity, ready, inset, send }) => {
    const { t } = useTranslation('smartHome');
    const { entityId, domain, state } = entity;
    const name = displayName(entity);
    const on = isGlowing(state);
    const usable = ready && Boolean(state?.available);
    const Icon = deviceIcon(domain, state, name);
    const tap = () => {
        void send(domain === 'switch' ? { entityId, action: 'toggle' } : { entityId, action: on ? 'turn_off' : 'turn_on' }).catch(() => undefined);
    };
    return (
        <div className={shell(inset)} data-inset={inset} data-on={on} data-off={state?.available ? undefined : 'unreachable'}>
            <button type="button" className="smart-tile-tap focus-circe-gold" aria-pressed={on} disabled={!usable} onClick={tap}>
                <span className="smart-niche"><Icon className="h-5 w-5" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-body font-semibold leading-tight">{name}</span>
                    <span className="mt-0.5 block truncate text-caption text-muted-foreground">{stateText(state, name, t)}</span>
                </span>
            </button>
            {state?.light?.dimmable && (
                // Below the tap area, never over it: the slider's 44px hit box
                // used to cover the bottom of the on/off button, so a tap there
                // set the brightness instead of switching the light.
                <div className="px-4 pb-1">
                    <BrightnessSlider
                        label={t('controls.brightness', { name })}
                        value={state.light.brightnessPct}
                        disabled={!usable}
                        onChange={(brightnessPct) => send({ entityId, action: 'turn_on', brightnessPct })}
                    />
                </div>
            )}
        </div>
    );
};

// ── Heating and cooling ──────────────────────────────────────────────────────

/** Taps on − and + are gathered, so a split system hears one new target and beeps once. */
const SETTLE_TARGET_MS = 700;

export const ClimateTile: React.FC<TileProps> = ({ entity, ready, inset, send }) => {
    const { t } = useTranslation('smartHome');
    const units = useUnits();
    const { entityId, state } = entity;
    const climate = state?.climate ?? null;
    const name = displayName(entity);
    const Icon = deviceIcon('climate', state, name);
    const [draft, setDraft] = useState<number | null>(null);
    const timer = useRef(0);
    useEffect(() => () => window.clearTimeout(timer.current), []);

    const target = draft ?? climate?.target ?? null;
    const usable = ready && Boolean(state?.available) && climate !== null && target !== null;
    const step = (direction: 1 | -1) => {
        if (!climate || target === null) return;
        const next = Math.min(climate.max, Math.max(climate.min, Math.round((target + direction * climate.step) * 10) / 10));
        setDraft(next);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
            setDraft(null);
            void send({ entityId, action: 'set_temperature', temperature: next }).catch(() => undefined);
        }, SETTLE_TARGET_MS);
    };
    const degrees = (value: number) => formatClimate(value, climate?.unit ?? 'celsius', units);

    return (
        <div className={shell(inset)} data-inset={inset} data-on={isGlowing(state)} data-off={state?.available ? undefined : 'unreachable'}>
            <div className="smart-tile-tap">
                <span className="smart-niche"><Icon className="h-5 w-5" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-body font-semibold leading-tight">{name}</span>
                    <span className="mt-0.5 block truncate text-caption text-muted-foreground">
                        {stateText(state, name, t)}
                        {inset && climate?.current != null && <span className="text-foreground"> · {degrees(climate.current)}</span>}
                    </span>
                </span>
                {!inset && climate?.current != null && (
                    <span className="shrink-0 font-serif text-h1 tabular-nums" title={t('climate.now')}>{degrees(climate.current)}</span>
                )}
            </div>
            {climate && (
                <div className="flex items-center justify-between gap-2 px-4 pb-3">
                    {target !== null ? (
                        <>
                            <button type="button" className="smart-step focus-circe-gold" disabled={!usable || target <= climate.min} aria-label={t('climate.cooler', { name })} onClick={() => step(-1)}>
                                <Minus className="h-5 w-5" aria-hidden="true" />
                            </button>
                            <span className="text-center leading-tight" aria-live="polite">
                                <span className="block text-micro text-muted-foreground">{t('climate.target')}</span>
                                <span className="font-serif text-h2 tabular-nums">{degrees(target)}</span>
                            </span>
                            <button type="button" className="smart-step focus-circe-gold" disabled={!usable || target >= climate.max} aria-label={t('climate.warmer', { name })} onClick={() => step(1)}>
                                <Plus className="h-5 w-5" aria-hidden="true" />
                            </button>
                        </>
                    ) : climate.low !== null && climate.high !== null ? (
                        // A range is set in Home Assistant; here it is only read.
                        <span className="text-caption text-muted-foreground">
                            {t('climate.target')} <span className="font-serif text-foreground">{degrees(climate.low)} – {degrees(climate.high)}</span>
                        </span>
                    ) : null}
                </div>
            )}
        </div>
    );
};
