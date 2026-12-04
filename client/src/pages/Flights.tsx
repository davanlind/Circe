import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Crosshair, Plane, Radio, Square } from 'lucide-react';
import { api } from '../lib/api';
import { cn } from '../lib/utils';
import { formatTime } from '../i18n/format';
import { useAuth } from '../contexts/AuthContext';
import { useUnits } from '../contexts/HouseholdPreferencesContext';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Select, useToast } from '../components/ui';
import { Emblem } from '../components/ui/Emblem';
import { SECTION_EMBLEMS } from '../design/sectionEmblems';
import { AircraftSilhouette } from '../components/flights/AircraftSilhouette';
import { FlightDetails } from '../components/flights/FlightDetails';
import { SkyRadar } from '../components/flights/SkyRadar';
import {
    compassPoint,
    formatAltitude,
    formatDistance,
    loadSightings,
    recordSightings,
    routeCodes,
    useFlights,
    type FlightAircraft,
    type FlightSighting,
    type FlightTrackerSettings,
    type FlightsSnapshot,
} from '../lib/flights';

// The Kiosk alert radii offered, in km.
const RADIUS_OPTIONS = [1, 2, 3, 5, 8, 10, 15, 20];
// The flyover overlay radii offered, in km (the feed reaches 25 km).
const OVERLAY_RADIUS_OPTIONS = [3, 5, 8, 10, 12, 15, 20, 25];

interface Draft { enabled: boolean; latitude: string; longitude: string; radiusKm: string; overlayRadiusKm: string }

const draftOf = (settings: FlightTrackerSettings): Draft => ({
    enabled: settings.enabled,
    latitude: String(settings.latitude),
    longitude: String(settings.longitude),
    radiusKm: String(settings.radiusKm),
    overlayRadiusKm: String(settings.overlayRadiusKm),
});

const radiusChoices = (offered: number[], current: string, label: (km: number) => string) =>
    Array.from(new Set([...offered, Number(current)]))
        .filter((km) => Number.isFinite(km))
        .sort((a, b) => a - b)
        .map((km) => ({ value: String(km), label: label(km) }));

/** One aircraft of the nearby list: silhouette on its heading, who, what, where. */
const AircraftRow: React.FC<{ aircraft: FlightAircraft }> = ({ aircraft }) => {
    const { t } = useTranslation('flights');
    const route = routeCodes(aircraft);
    return (
        <li className="flex items-center gap-3 py-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center">
                <AircraftSilhouette
                    category={aircraft.category}
                    className={cn('h-8 w-8', aircraft.onGround && 'opacity-50')}
                    style={{ transform: `rotate(${aircraft.trackDeg ?? 0}deg)` }}
                />
            </span>
            <div className="min-w-0 flex-1">
                <p className="truncate text-body font-semibold text-foreground">
                    {aircraft.airline ?? aircraft.callsign ?? t('unknownAirline')}
                    {aircraft.airline && aircraft.callsign && (
                        <span className="ml-2 font-normal text-muted-foreground">{aircraft.callsign}</span>
                    )}
                </p>
                <p className="truncate text-caption text-muted-foreground">
                    {[aircraft.aircraftType, route ?? t('localFlight')].filter(Boolean).join(' · ')}
                </p>
            </div>
            <div className="shrink-0 text-right">
                <p className="font-serif text-caption tabular-nums text-foreground">
                    {aircraft.onGround
                        ? t('onGround')
                        : formatAltitude(aircraft.altitudeFt) ?? '—'}
                </p>
                <p className="text-micro tabular-nums text-muted-foreground">
                    {formatDistance(aircraft.distanceKm)} {t(`compass.${compassPoint(aircraft.bearingDeg)}`)}
                </p>
            </div>
        </li>
    );
};

const Flights: React.FC = () => {
    const { t } = useTranslation(['flights', 'nav']);
    const { user } = useAuth();
    // Distances and altitudes in the household's units; re-render when they change.
    useUnits();
    const { showToast } = useToast();
    const canEdit = Boolean(user?.is_owner) || (user?.role ?? '').toLowerCase() !== 'enfant';
    const { snapshot, receivedAt, error, reload, accept } = useFlights('browse');

    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 5_000);
        return () => window.clearInterval(timer);
    }, []);

    // What crossed the alert zone while this page was open, this session.
    const [sightings, setSightings] = useState<FlightSighting[]>(loadSightings);
    useEffect(() => {
        if (snapshot) setSightings((previous) => recordSightings(previous, snapshot.aircraft));
    }, [snapshot]);

    // Settings form, filled from the server until someone edits it.
    const [draft, setDraft] = useState<Draft | null>(null);
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [locating, setLocating] = useState(false);
    useEffect(() => {
        if (snapshot && !dirty) setDraft(draftOf(snapshot.settings));
    }, [snapshot, dirty]);
    const change = (next: Partial<Draft>) => {
        setDraft((previous) => (previous ? { ...previous, ...next } : previous));
        setDirty(true);
    };

    const [preset, setPreset] = useState('');
    const [testing, setTesting] = useState(false);

    const overhead = useMemo(() => (snapshot?.aircraft ?? []).filter((a) => a.inAlertZone), [snapshot]);
    const nearby = useMemo(() => (snapshot?.aircraft ?? []).filter((a) => !a.inAlertZone), [snapshot]);
    const radiusKm = snapshot?.settings.radiusKm ?? 3;
    const browseRadiusKm = snapshot?.browseRadiusKm ?? 25;
    const presets = snapshot?.simulationPresets ?? [];
    const chosenPreset = preset || presets[0]?.id || '';

    const seconds = Math.max(0, Math.round((now - receivedAt) / 1000));
    const statusLine = (s: FlightsSnapshot | null): string => {
        if (!s) return error ? t('status.error') : t('status.unavailable');
        if (s.status === 'ok') return t('status.ok', { seconds, source: s.source ?? '' });
        if (s.status === 'stale') return t('status.stale');
        if (s.status === 'disabled') return t('status.disabled');
        return t('status.unavailable');
    };

    const save = async () => {
        if (!draft || saving) return;
        const latitude = Number(draft.latitude);
        const longitude = Number(draft.longitude);
        if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180
            || draft.latitude.trim() === '' || draft.longitude.trim() === '') {
            showToast({ title: t('settings.invalid') });
            return;
        }
        setSaving(true);
        try {
            await api.put('/api/flights/settings', {
                enabled: draft.enabled, latitude, longitude, radiusKm: Number(draft.radiusKm),
                overlayRadiusKm: Number(draft.overlayRadiusKm),
            });
            setDirty(false);
            showToast({ title: t('settings.saved') });
            await reload();
        } catch {
            showToast({ title: t('settings.saveError') });
        } finally {
            setSaving(false);
        }
    };

    const fillFromDevice = () => {
        if (!navigator.geolocation) {
            showToast({ title: t('settings.locationError') });
            return;
        }
        setLocating(true);
        navigator.geolocation.getCurrentPosition(
            (position) => {
                change({
                    latitude: position.coords.latitude.toFixed(5),
                    longitude: position.coords.longitude.toFixed(5),
                });
                setLocating(false);
            },
            () => {
                showToast({ title: t('settings.locationError') });
                setLocating(false);
            },
            { enableHighAccuracy: false, timeout: 15_000, maximumAge: 600_000 }
        );
    };

    const startTest = async () => {
        setTesting(true);
        try {
            const response = await api.post<{ success: boolean; data: FlightsSnapshot }>('/api/flights/simulate', { preset: chosenPreset });
            if (response.success) accept(response.data);
            showToast({ title: t('test.started') });
        } catch {
            showToast({ title: t('test.error') });
        } finally {
            setTesting(false);
        }
    };

    const stopTest = async () => {
        try {
            await api.delete('/api/flights/simulate');
            await reload();
        } catch {
            showToast({ title: t('test.error') });
        }
    };

    return (
        <div className="mx-auto max-w-4xl space-y-6 xl:max-w-7xl">
            <div className="flex items-center gap-4">
                <span className="section-tile flex h-16 w-16 shrink-0 items-center justify-center rounded-[1.25rem]">
                    <Emblem name={SECTION_EMBLEMS['/flights']} className="icon-glow h-10 w-10" />
                </span>
                <div className="min-w-0 flex-1">
                    <h1 className="font-serif text-h1 text-foreground">{t('title')}</h1>
                    <p className="text-body text-muted-foreground">{t('subtitle')}</p>
                    <p className="mt-1 flex items-center gap-1.5 text-micro text-muted-foreground">
                        <Radio className={cn('h-3.5 w-3.5', snapshot?.status === 'ok' ? 'text-success' : 'text-muted-foreground')} />
                        {statusLine(snapshot)}
                    </p>
                </div>
            </div>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
                <div className="space-y-6 xl:col-span-2">
                    {/* Inside the Kiosk alert zone */}
                    <Card hover={false}>
                        <CardHeader>
                            <CardTitle className="font-serif">{t('overheadNow')}</CardTitle>
                            <p className="text-caption text-muted-foreground">{t('alertZoneHint', { radius: formatDistance(radiusKm) })}</p>
                        </CardHeader>
                        <CardContent>
                            {overhead.length > 0 ? (
                                <div className="space-y-5">
                                    <FlightDetails aircraft={overhead[0]} others={overhead.length - 1} />
                                    {overhead.length > 1 && (
                                        <ul className="divide-y divide-border border-t border-border">
                                            {overhead.slice(1).map((aircraft) => <AircraftRow key={aircraft.hex} aircraft={aircraft} />)}
                                        </ul>
                                    )}
                                </div>
                            ) : (
                                <p className="py-6 text-center text-body text-muted-foreground">{t('nothingOverhead', { radius: formatDistance(radiusKm) })}</p>
                            )}
                        </CardContent>
                    </Card>

                    {/* The wider sky */}
                    <Card hover={false}>
                        <CardHeader>
                            <CardTitle className="font-serif">{t('nearby')}</CardTitle>
                            <p className="text-caption text-muted-foreground">{t('nearbyHint', { radius: formatDistance(browseRadiusKm) })}</p>
                        </CardHeader>
                        <CardContent>
                            <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-[minmax(0,18rem)_1fr]">
                                <SkyRadar
                                    aircraft={snapshot?.aircraft ?? []}
                                    alertRadiusKm={radiusKm}
                                    browseRadiusKm={browseRadiusKm}
                                    className="mx-auto w-full max-w-[18rem]"
                                />
                                {nearby.length > 0 ? (
                                    <ul className="divide-y divide-border">
                                        {nearby.map((aircraft) => <AircraftRow key={aircraft.hex} aircraft={aircraft} />)}
                                    </ul>
                                ) : (
                                    <p className="py-6 text-center text-body text-muted-foreground md:text-left">
                                        {t('nothingNearby', { radius: formatDistance(browseRadiusKm) })}
                                    </p>
                                )}
                            </div>
                        </CardContent>
                    </Card>
                </div>

                <div className="space-y-6">
                    {/* Test Overhead Flyover */}
                    <Card hover={false}>
                        <CardHeader>
                            <CardTitle className="font-serif">{t('test.title')}</CardTitle>
                            <p className="text-caption text-muted-foreground">{t('test.hint')}</p>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            {presets.length > 0 && (
                                <Select
                                    value={chosenPreset}
                                    onValueChange={setPreset}
                                    options={presets.map((p) => ({
                                        value: p.id,
                                        label: [p.airline || p.callsign, p.aircraftType, [p.origin, p.destination].filter(Boolean).join(' → ')]
                                            .filter(Boolean).join(' · '),
                                    }))}
                                />
                            )}
                            {snapshot?.simulation.active ? (
                                <div className="flex items-center justify-between gap-3 rounded-input border border-hearth/40 bg-hearth/10 px-3 py-2.5">
                                    <span className="text-caption font-medium text-hearth">{t('test.running')}</span>
                                    <Button variant="ghost" size="sm" onClick={() => void stopTest()}>
                                        <Square className="mr-1.5 h-3.5 w-3.5" /> {t('test.stop')}
                                    </Button>
                                </div>
                            ) : (
                                <Button className="w-full" onClick={() => void startTest()} disabled={testing || !snapshot}>
                                    <Plane className="mr-2 h-4 w-4" /> {t('test.button')}
                                </Button>
                            )}
                        </CardContent>
                    </Card>

                    {/* Seen overhead this session */}
                    <Card hover={false}>
                        <CardHeader>
                            <CardTitle className="font-serif">{t('sightings.title')}</CardTitle>
                        </CardHeader>
                        <CardContent>
                            {sightings.length === 0 ? (
                                <p className="text-caption text-muted-foreground">{t('sightings.empty')}</p>
                            ) : (
                                <ul className="divide-y divide-border">
                                    {sightings.map((sighting) => (
                                        <li key={`${sighting.aircraft.hex}-${sighting.firstSeen}`} className="flex items-center gap-3 py-2.5">
                                            <AircraftSilhouette category={sighting.aircraft.category} className="h-6 w-6 shrink-0" />
                                            <div className="min-w-0 flex-1">
                                                <p className="truncate text-caption font-semibold text-foreground">
                                                    {sighting.aircraft.airline ?? sighting.aircraft.callsign ?? t('unknownAirline')}
                                                    {sighting.aircraft.simulated && (
                                                        <span className="ml-1.5 font-normal text-muted-foreground">({t('simulated')})</span>
                                                    )}
                                                </p>
                                                <p className="truncate text-micro text-muted-foreground">
                                                    {[sighting.aircraft.aircraftType, routeCodes(sighting.aircraft)].filter(Boolean).join(' · ')}
                                                </p>
                                            </div>
                                            <p className="shrink-0 text-right text-micro tabular-nums text-muted-foreground">
                                                {t('sightings.at', {
                                                    time: formatTime(new Date(sighting.firstSeen)),
                                                    distance: formatDistance(sighting.closestKm),
                                                })}
                                            </p>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </CardContent>
                    </Card>

                    {/* Settings */}
                    <Card hover={false}>
                        <CardHeader>
                            <CardTitle className="font-serif">{t('settings.title')}</CardTitle>
                            {!canEdit && <p className="text-caption text-muted-foreground">{t('settings.parentOnly')}</p>}
                        </CardHeader>
                        <CardContent>
                            {draft && (
                                <fieldset disabled={!canEdit || saving} className="space-y-5">
                                    <div className="flex items-start justify-between gap-4">
                                        <div>
                                            <p className="text-caption font-medium text-foreground">{t('settings.enabled')}</p>
                                            <p className="mt-0.5 text-micro text-muted-foreground">{t('settings.enabledHint')}</p>
                                        </div>
                                        <button
                                            type="button"
                                            role="switch"
                                            aria-checked={draft.enabled}
                                            aria-label={t('settings.enabled')}
                                            onClick={() => change({ enabled: !draft.enabled })}
                                            className={cn(
                                                "relative h-7 w-12 shrink-0 rounded-full transition-colors focus-circe-gold before:absolute before:-inset-x-1 before:-inset-y-2 before:content-[''] disabled:opacity-50",
                                                draft.enabled ? 'bg-primary' : 'border border-border bg-surface-2'
                                            )}
                                        >
                                            <span className={cn(
                                                'absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all',
                                                draft.enabled ? 'left-6' : 'left-1'
                                            )} />
                                        </button>
                                    </div>

                                    <div>
                                        <p className="mb-2 text-caption font-medium text-foreground">{t('settings.home')}</p>
                                        <div className="grid grid-cols-2 gap-3">
                                            <Input
                                                id="flights-latitude"
                                                label={t('settings.latitude')}
                                                value={draft.latitude}
                                                onChange={(e) => change({ latitude: e.target.value })}
                                                inputMode="decimal"
                                            />
                                            <Input
                                                id="flights-longitude"
                                                label={t('settings.longitude')}
                                                value={draft.longitude}
                                                onChange={(e) => change({ longitude: e.target.value })}
                                                inputMode="decimal"
                                            />
                                        </div>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            className="mt-2"
                                            onClick={fillFromDevice}
                                            disabled={locating || !canEdit}
                                        >
                                            <Crosshair className="mr-1.5 h-4 w-4" />
                                            {locating ? t('settings.locating') : t('settings.useDevice')}
                                        </Button>
                                    </div>

                                    <div>
                                        <label className="mb-1.5 block text-caption font-medium text-foreground">{t('settings.radius')}</label>
                                        <Select
                                            value={draft.radiusKm}
                                            onValueChange={(value) => change({ radiusKm: value })}
                                            options={radiusChoices(RADIUS_OPTIONS, draft.radiusKm, (km) => t('settings.radiusValue', { radius: formatDistance(km) }))}
                                        />
                                        <p className="mt-1.5 text-micro text-muted-foreground">{t('settings.radiusHint', { browse: formatDistance(browseRadiusKm) })}</p>
                                    </div>

                                    <div>
                                        <label className="mb-1.5 block text-caption font-medium text-foreground">{t('settings.overlayRadius')}</label>
                                        <Select
                                            value={draft.overlayRadiusKm}
                                            onValueChange={(value) => change({ overlayRadiusKm: value })}
                                            options={radiusChoices(OVERLAY_RADIUS_OPTIONS, draft.overlayRadiusKm, (km) => t('settings.radiusValue', { radius: formatDistance(km) }))}
                                        />
                                        <p className="mt-1.5 text-micro text-muted-foreground">{t('settings.overlayRadiusHint')}</p>
                                    </div>

                                    <p className="text-micro text-muted-foreground">{t('settings.homeAssistantHint')}</p>

                                    {canEdit && (
                                        <Button className="w-full" onClick={() => void save()} disabled={!dirty || saving}>
                                            {t('settings.save')}
                                        </Button>
                                    )}
                                </fieldset>
                            )}
                        </CardContent>
                    </Card>
                </div>
            </div>
        </div>
    );
};

export default Flights;
