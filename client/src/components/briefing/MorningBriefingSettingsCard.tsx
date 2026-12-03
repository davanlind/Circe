import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, BellRing, CheckCircle, Eye, Loader2, Sunrise } from 'lucide-react';
import { Button, Card, CardContent, Dialog, useToast } from '../ui';
import { SwitchRow } from '../app/SettingsControls';
import { useAuth } from '../../contexts/AuthContext';
import { useWebSocketUpdates } from '../../hooks/useWebSocketUpdates';
import { api, ApiError } from '../../lib/api';
import type { MorningBriefing, MorningBriefingSettings, MorningBriefingSettingsUpdate } from '../../lib/briefing';
import { currentPushEndpoint, fetchBriefing, saveBriefingSettings, sendTestBriefingPush } from '../../lib/briefing';
import { formatTime } from '../../i18n/format';
import { clockToday } from '../../lib/quietHours';
import { longDay } from '../../lib/spells';
import { MorningBriefingView } from './MorningBriefingView';

/**
 * Settings for Circe Morning Briefing, family-wide: on or off (the Kiosk card
 * and the daily push), when the push goes out, the push and the Gemini
 * summary, and which parts it reads. A preview shows today's briefing as it
 * stands, and a test push sends it to this device alone (the day's real push
 * still goes, a test never counts as it). Switches save at once, the time when
 * it settles. Parents change it; everyone may preview and test.
 */

type Section = 'includeWeather' | 'includeCalendar' | 'includeTasks' | 'includePantry' | 'includeBeachDay';

const SECTIONS: ReadonlyArray<{ key: Section; label: string; module?: string }> = [
    { key: 'includeWeather', label: 'weather' },
    { key: 'includeCalendar', label: 'calendar' },
    { key: 'includeTasks', label: 'tasks' },
    { key: 'includePantry', label: 'pantry', module: 'pantry' },
    { key: 'includeBeachDay', label: 'beachDay' },
];

const SEND_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

type TestState =
    | { state: 'idle' }
    | { state: 'sending' }
    | { state: 'sent'; title: string; body: string }
    | { state: 'failed'; message: string };

const MorningBriefingSettingsCard: React.FC<{ isParent: boolean }> = ({ isParent }) => {
    const { t } = useTranslation(['briefing', 'household']);
    const { isModuleEnabled } = useAuth();
    const { showToast } = useToast();
    const { hash } = useLocation();
    const card = useRef<HTMLDivElement>(null);
    const [settings, setSettings] = useState<MorningBriefingSettings | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [sendTime, setSendTime] = useState('07:00');
    const timeTimer = useRef(0);
    const editing = useRef(0);

    const [previewOpen, setPreviewOpen] = useState(false);
    const [preview, setPreview] = useState<MorningBriefing | null>(null);
    const [previewFailed, setPreviewFailed] = useState(false);
    const [test, setTest] = useState<TestState>({ state: 'idle' });
    const disabled = !isParent || settings === null;

    const load = useCallback(async () => {
        try {
            const answer = (await api.get<{ success: boolean; data: MorningBriefingSettings }>('/api/circe/briefing/settings')).data;
            // A switch still saving keeps what it shows until its answer comes back.
            if (editing.current > 0) return;
            setSettings(answer);
            if (!timeTimer.current) setSendTime(answer.sendTime);
            setLoadFailed(false);
        } catch {
            setLoadFailed(true);
        }
    }, []);

    useEffect(() => { void load(); }, [load]);
    useEffect(() => () => window.clearTimeout(timeTimer.current), []);
    useWebSocketUpdates('briefing', () => { void load(); });

    useEffect(() => {
        if (hash === '#morning-briefing' && settings) card.current?.scrollIntoView({ block: 'start' });
    }, [hash, settings]);

    const save = async (update: MorningBriefingSettingsUpdate) => {
        if (!settings) return;
        const before = settings;
        setSettings({ ...settings, ...update });
        editing.current += 1;
        try {
            // The time field keeps its own value, so one still being typed stays as it is.
            setSettings(await saveBriefingSettings(update));
        } catch {
            setSettings(before);
            if (update.sendTime !== undefined) setSendTime(before.sendTime);
            showToast({ title: t('household:saveError') });
        } finally {
            editing.current -= 1;
        }
    };

    const changeTime = (value: string) => {
        setSendTime(value);
        window.clearTimeout(timeTimer.current);
        timeTimer.current = 0;
        if (!SEND_TIME.test(value) || value === settings?.sendTime) return;
        timeTimer.current = window.setTimeout(() => {
            timeTimer.current = 0;
            void save({ sendTime: value });
        }, 900);
    };

    const openPreview = async () => {
        setPreviewOpen(true);
        setPreviewFailed(false);
        try {
            setPreview((await fetchBriefing()).briefing);
        } catch {
            setPreviewFailed(true);
        }
    };

    const sendTest = async () => {
        setTest({ state: 'sending' });
        // The demo has no service worker; its pretend server answers any address.
        const endpoint = import.meta.env.VITE_DEMO ? 'https://push.demo.invalid/this-device' : await currentPushEndpoint();
        if (!endpoint) {
            setTest({ state: 'failed', message: t('settings.test.noSubscription') });
            return;
        }
        try {
            const result = await sendTestBriefingPush(endpoint);
            setTest({ state: 'sent', title: result.title, body: result.body });
        } catch (error) {
            const code = error instanceof ApiError ? (error.status === 429 ? 'rate_limited' : error.message) : '';
            const known = ['push_not_configured', 'not_subscribed', 'push_failed', 'rate_limited'];
            setTest({ state: 'failed', message: t(`settings.test.${known.includes(code) ? code : 'error'}`) });
        }
    };

    const sections = SECTIONS.filter((section) => !section.module || isModuleEnabled(section.module));

    return (
        <div ref={card} id="morning-briefing" className="scroll-mt-24">
            <Card>
                <CardContent className="p-6">
                    <div className="flex items-start gap-4">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-primary-soft text-primary">
                            <Sunrise className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                            <h3 className="text-caption font-semibold text-foreground">{t('title')}</h3>
                            <p className="mt-1 text-micro text-muted-foreground">{t('settings.subtitle')}</p>
                            {!isParent && (
                                <p className="mt-3 flex items-center gap-1 text-micro text-muted-foreground">
                                    <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                                    {t('household:parentOnly')}
                                </p>
                            )}
                            {loadFailed && !settings && (
                                <p className="mt-3 flex items-center gap-1 text-micro text-destructive" role="alert">
                                    <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                                    {t('settings.loadError')}
                                </p>
                            )}
                            {!settings && !loadFailed && (
                                <Loader2 className="mt-4 h-5 w-5 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label={t('page.loading')} />
                            )}

                            {settings && (
                                <>
                                    <div className="mt-5 space-y-4">
                                        <SwitchRow
                                            label={t('settings.enabled')}
                                            hint={t('settings.enabledHint')}
                                            checked={settings.enabled}
                                            disabled={disabled}
                                            onChange={(enabled) => { void save({ enabled }); }}
                                        />
                                        <label className="block max-w-xs">
                                            <span className="mb-1.5 block text-caption font-medium text-foreground">{t('settings.sendTime')}</span>
                                            <input
                                                type="time"
                                                value={sendTime}
                                                disabled={disabled}
                                                onChange={(event) => changeTime(event.target.value)}
                                                className="input-nexus w-full tabular-nums"
                                            />
                                            <span className="mt-1 block text-micro text-muted-foreground">
                                                {t('settings.sendTimeHint', {
                                                    time: SEND_TIME.test(sendTime) ? formatTime(clockToday(sendTime)) : sendTime,
                                                    zone: settings.timeZone.replace(/_/g, ' '),
                                                })}
                                            </span>
                                        </label>
                                        <SwitchRow
                                            label={t('settings.push')}
                                            hint={t('settings.pushHint')}
                                            checked={settings.pushEnabled}
                                            disabled={disabled}
                                            onChange={(pushEnabled) => { void save({ pushEnabled }); }}
                                        />
                                        <SwitchRow
                                            label={t('settings.aiSummary')}
                                            hint={t('settings.aiSummaryHint')}
                                            checked={settings.aiSummaryEnabled}
                                            disabled={disabled}
                                            onChange={(aiSummaryEnabled) => { void save({ aiSummaryEnabled }); }}
                                        />
                                    </div>

                                    {/* What it reads */}
                                    <fieldset className="mt-6 border-t border-border pt-5">
                                        <legend className="sr-only">{t('settings.sectionsTitle')}</legend>
                                        <p className="text-micro font-semibold uppercase tracking-[0.16em] text-muted-foreground" aria-hidden="true">{t('settings.sectionsTitle')}</p>
                                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                                            {sections.map((section) => (
                                                <label
                                                    key={section.key}
                                                    className={`flex items-center gap-3 rounded-input border border-border bg-card px-3 py-2.5 ${isParent ? 'cursor-pointer hover:bg-surface-2' : 'opacity-80'}`}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={settings[section.key]}
                                                        disabled={disabled}
                                                        onChange={(event) => {
                                                            const update: MorningBriefingSettingsUpdate = {};
                                                            update[section.key] = event.target.checked;
                                                            void save(update);
                                                        }}
                                                        className="h-4 w-4 rounded border-border accent-hearth"
                                                    />
                                                    <span className="text-caption font-medium text-foreground">{t(`sections.${section.label}`)}</span>
                                                </label>
                                            ))}
                                        </div>
                                    </fieldset>

                                    {/* Preview and test */}
                                    <div className="mt-6 flex flex-wrap gap-2 border-t border-border pt-5">
                                        <Button type="button" variant="secondary" size="sm" onClick={() => { void openPreview(); }}>
                                            <Eye className="mr-2 h-4 w-4" aria-hidden="true" />{t('settings.preview')}
                                        </Button>
                                        <Button type="button" variant="secondary" size="sm" onClick={() => { void sendTest(); }} disabled={test.state === 'sending'}>
                                            {test.state === 'sending'
                                                ? <Loader2 className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                                                : <BellRing className="mr-2 h-4 w-4" aria-hidden="true" />}
                                            {t('settings.testPush')}
                                        </Button>
                                        <Link to="/briefing">
                                            <Button type="button" variant="ghost" size="sm">{t('settings.openPage')}</Button>
                                        </Link>
                                    </div>
                                    <div aria-live="polite">
                                        {test.state === 'sent' && (
                                            <p className="mt-3 flex items-start gap-1.5 text-micro text-success">
                                                <CheckCircle className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
                                                <span>{t('settings.test.sent', { title: test.title })}</span>
                                            </p>
                                        )}
                                        {test.state === 'failed' && (
                                            <p className="mt-3 flex items-start gap-1.5 text-micro text-destructive">
                                                <AlertCircle className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
                                                <span>{test.message}</span>
                                            </p>
                                        )}
                                    </div>
                                    <p className="mt-3 text-micro text-muted-foreground">
                                        {settings.lastSentDate
                                            ? t('settings.lastSent', { day: longDay(settings.lastSentDate) })
                                            : t('settings.neverSent')}
                                    </p>
                                </>
                            )}
                        </div>
                    </div>
                </CardContent>
            </Card>

            <Dialog
                open={previewOpen}
                onOpenChange={setPreviewOpen}
                title={t('settings.previewTitle')}
                description={preview ? longDay(preview.date) : undefined}
                className="sm:max-w-2xl"
            >
                <div>
                    {!preview && !previewFailed && (
                        <div className="flex justify-center py-10 text-muted-foreground" role="status" aria-label={t('page.loading')}>
                            <Loader2 className="h-7 w-7 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                        </div>
                    )}
                    {previewFailed && !preview && <p className="text-body text-muted-foreground" role="alert">{t('page.error')}</p>}
                    {preview && (
                        <>
                            <MorningBriefingView briefing={preview} heading={false} />
                            {/* The day's push as the phone shows it. Plain, inside the sheet. */}
                            <div className="mt-6 border-t border-border pt-5">
                                <p className="text-micro font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t('settings.pushPreview')}</p>
                                <div className="mt-2 flex items-start gap-3 rounded-input border border-border bg-surface-2/60 p-3">
                                    <img src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" className="h-9 w-9 shrink-0 rounded-[0.6rem]" />
                                    <div className="min-w-0">
                                        <p className="text-caption font-semibold text-foreground">{preview.push.title}</p>
                                        <p className="text-caption text-muted-foreground">{preview.push.body}</p>
                                    </div>
                                </div>
                            </div>
                        </>
                    )}
                </div>
            </Dialog>
        </div>
    );
};

export default MorningBriefingSettingsCard;
