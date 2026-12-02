import React, { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SmartHomeCommand, SmartHomeEntity } from '@openfamily/shared';
import { Button, Dialog, useToast } from '../ui';
import { commandErrorKey, type SmartHomeFeed } from '../../lib/smartHome';
import { displayName } from '../../lib/smartHomeState';
import { cn } from '../../lib/utils';
import { ClimateTile, SwitchTile } from './DeviceTile';
import { badgeTone, deviceIcon, sensorKind, stateText } from './deviceLook';

// A set of devices as Circe shows them, on the Smart Home page (one room) and
// in the Kiosk's Quick Controls: status badges first (doors, doorbell, motion),
// then the tiles, then the scenes and scripts to cast.

/** Dragging a slider on a dead bulb is one message, not ten. */
const SAME_ERROR_MS = 4000;

interface DeviceControlsProps {
    entities: SmartHomeEntity[];
    feed: SmartHomeFeed;
    /** Plain fills, for use inside a glass card. */
    inset?: boolean;
    tilesClassName?: string;
}

export const DeviceControls: React.FC<DeviceControlsProps> = ({ entities, feed, inset = false, tilesClassName }) => {
    const { t } = useTranslation('smartHome');
    const { showToast } = useToast();
    const { ready, send } = feed;
    const [askLock, setAskLock] = useState<SmartHomeEntity | null>(null);
    const lastError = useRef({ entityId: '', at: 0 });

    /** Every command goes through here: what failed is said, and the tile is already back. */
    const run = useCallback(async (entity: SmartHomeEntity, command: SmartHomeCommand) => {
        try {
            await send(command);
        } catch (error) {
            const now = Date.now();
            if (lastError.current.entityId !== entity.entityId || now - lastError.current.at > SAME_ERROR_MS) {
                showToast({ title: t('errors.title', { name: displayName(entity) }), description: t(`errors.${commandErrorKey(error)}` as 'errors.other') });
            }
            lastError.current = { entityId: entity.entityId, at: now };
            throw error;
        }
    }, [send, showToast, t]);

    const badges = entities.filter(({ domain }) => domain === 'lock' || domain === 'binary_sensor' || domain === 'camera');
    const tiles = entities.filter(({ domain }) => domain === 'light' || domain === 'switch' || domain === 'climate');
    const spells = entities.filter(({ domain }) => domain === 'scene' || domain === 'script');

    return (
        <div className="space-y-4">
            {badges.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                    {badges.map((entity) => (
                        <li key={entity.entityId} className="min-w-0 max-w-full">
                            <Badge entity={entity} ready={ready} onLock={() => setAskLock(entity)} />
                        </li>
                    ))}
                </ul>
            )}
            {tiles.length > 0 && (
                <div className={cn('grid items-stretch gap-3', tilesClassName ?? 'grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4')}>
                    {tiles.map((entity) => {
                        const Tile = entity.domain === 'climate' ? ClimateTile : SwitchTile;
                        return <Tile key={entity.entityId} entity={entity} ready={ready} inset={inset} send={(command) => run(entity, command)} />;
                    })}
                </div>
            )}
            {spells.length > 0 && (
                <div className="flex flex-wrap gap-2.5">
                    {spells.map((entity) => (
                        <SceneButton
                            key={entity.entityId}
                            entity={entity}
                            ready={ready}
                            cast={feed.busy(entity.entityId)}
                            onCast={() => void run(entity, { entityId: entity.entityId, action: 'activate' }).catch(() => undefined)}
                        />
                    ))}
                </div>
            )}
            <LockDialog
                entity={askLock}
                onClose={() => setAskLock(null)}
                onConfirm={(entity, action) => void run(entity, { entityId: entity.entityId, action, confirmed: true }).catch(() => undefined)}
            />
        </div>
    );
};

// ── Status badges ────────────────────────────────────────────────────────────

const Badge: React.FC<{ entity: SmartHomeEntity; ready: boolean; onLock: () => void }> = ({ entity, ready, onLock }) => {
    const { t } = useTranslation('smartHome');
    const { domain, state } = entity;
    const name = displayName(entity);
    const Icon = deviceIcon(domain, state, name);
    const tone = badgeTone(state, name);
    const ringing = tone === 'lit' && state?.domain === 'binary_sensor' && sensorKind(state, name) === 'doorbell';
    const content = (
        <>
            <Icon className={cn('h-5 w-5 shrink-0', tone === 'lit' ? 'text-hearth' : tone === 'alarm' ? 'text-danger' : 'text-muted-foreground')} aria-hidden="true" />
            <span className="min-w-0 truncate">
                <span className="font-semibold">{name}</span>
                <span className={cn('ml-1.5', tone === 'calm' ? 'text-muted-foreground' : 'text-foreground')}>{stateText(state, name, t)}</span>
            </span>
        </>
    );
    const look = {
        className: 'smart-badge focus-circe-gold',
        'data-tone': tone,
        'data-ringing': ringing,
        'data-off': state?.available ? undefined : 'unreachable',
    };
    return domain === 'lock'
        ? <button type="button" {...look} disabled={!ready || !state?.available} aria-haspopup="dialog" onClick={onLock}>{content}</button>
        : <span {...look}>{content}</span>;
};

// ── Scenes and scripts ───────────────────────────────────────────────────────

const SceneButton: React.FC<{ entity: SmartHomeEntity; ready: boolean; cast: boolean; onCast: () => void }> = ({ entity, ready, cast, onCast }) => {
    const { t } = useTranslation('smartHome');
    const { domain, state } = entity;
    const name = displayName(entity);
    const Icon = deviceIcon(domain, state, name);
    const running = domain === 'script' && state?.state === 'on';
    return (
        <button
            type="button"
            className="smart-scene focus-circe-gold"
            data-cast={cast || running}
            data-off={state?.available ? undefined : 'unreachable'}
            disabled={!ready || !state?.available}
            aria-label={t('controls.cast', { name })}
            onClick={onCast}
        >
            <Icon className="icon-glow h-5 w-5 shrink-0 text-hearth" aria-hidden="true" />
            <span className="truncate">{name}</span>
            {running && <span className="text-caption font-normal text-muted-foreground">{t('states.running')}</span>}
        </button>
    );
};

// ── The prompt before a door moves ───────────────────────────────────────────

const LockDialog: React.FC<{
    entity: SmartHomeEntity | null;
    onClose: () => void;
    onConfirm: (entity: SmartHomeEntity, action: 'lock' | 'unlock') => void;
}> = ({ entity, onClose, onConfirm }) => {
    const { t } = useTranslation(['smartHome', 'common']);
    // What was asked when it opened: a door that moves meanwhile must not turn
    // a "Lock" under someone's finger into an "Unlock".
    const asked = useRef<{ entity: SmartHomeEntity; action: 'lock' | 'unlock' } | null>(null);
    if (entity && asked.current?.entity !== entity) {
        // Anything but a closed bolt is offered "Lock": the safe way round.
        const closed = entity.state?.state === 'locked' || entity.state?.state === 'locking';
        asked.current = { entity, action: closed ? 'unlock' : 'lock' };
    }
    if (!asked.current) return null;
    const { action } = asked.current;
    const name = displayName(asked.current.entity);
    return (
        <Dialog
            open={entity !== null}
            onOpenChange={(open) => { if (!open) onClose(); }}
            title={t(`smartHome:lockPrompt.${action}.title`, { name })}
            description={t(`smartHome:lockPrompt.${action}.description`)}
            className="sm:max-w-md"
        >
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <Button type="button" variant="secondary" size="lg" onClick={onClose}>{t('common:actions.cancel')}</Button>
                <Button
                    type="button"
                    size="lg"
                    onClick={() => {
                        onClose();
                        if (asked.current) onConfirm(asked.current.entity, action);
                    }}
                >
                    {t(`smartHome:lockPrompt.${action}.confirm`)}
                </Button>
            </div>
        </Dialog>
    );
};
