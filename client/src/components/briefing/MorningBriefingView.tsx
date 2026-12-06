import React from 'react';
import { useTranslation } from 'react-i18next';
import {
    CalendarCheck2, CalendarDays, Cake, CheckCircle2, CloudSun, Sun, Cloud, CloudFog, CloudDrizzle, CloudRain, CloudSnow, CloudLightning,
    MapPin, Refrigerator, Sparkles, Trash2, Umbrella, Wind, Waves, ListTodo,
} from 'lucide-react';
import type { BriefingSectionStatus, BriefingSky, MorningBriefing } from '../../lib/briefing';
import { wallClock } from '../../lib/briefing';
import { useUnits } from '../../contexts/HouseholdPreferencesContext';
import { formatTime } from '../../i18n/format';
import { formatTemperature } from '../../lib/units';
import { SHELTER_TONE, VERDICT_TONE, formatWind, longDay, whenOf } from '../../lib/spells';
import { cn } from '../../lib/utils';
import { Emblem } from '../ui/Emblem';

// Circe Morning Briefing, the day at a glance: the summary, then each part the
// household keeps in its briefing (weather, events, to-dos, use-soon pantry
// items, the next beach day). Plain content: whoever shows it gives it its
// glass (the Kiosk card, the briefing page) or its sheet (the Settings
// preview), so it is never glass inside glass.

export type BriefingSize = 'kiosk' | 'regular';

const SKY_ICONS: Record<BriefingSky, React.FC<{ className?: string }>> = {
    clear: Sun,
    mostly_clear: CloudSun,
    partly_cloudy: CloudSun,
    cloudy: Cloud,
    fog: CloudFog,
    drizzle: CloudDrizzle,
    rain: CloudRain,
    showers: CloudRain,
    thunderstorm: CloudLightning,
    snow: CloudSnow,
};

interface SectionProps {
    icon: React.FC<{ className?: string }>;
    title: string;
    status: BriefingSectionStatus;
    empty: string;
    size: BriefingSize;
    className?: string;
    children?: React.ReactNode;
}

const Section: React.FC<SectionProps> = ({ icon: Icon, title, status, empty, size, className, children }) => {
    const { t } = useTranslation('briefing');
    return (
        <section className={cn('min-w-0', className)} aria-label={title}>
            <h3 className={cn(
                'mb-2.5 flex items-center gap-2 font-sans font-semibold uppercase tracking-[0.16em] text-muted-foreground',
                size === 'kiosk' ? 'text-caption' : 'text-micro',
            )}>
                <Icon className={cn('shrink-0 text-hearth', size === 'kiosk' ? 'h-5 w-5' : 'h-4 w-4')} aria-hidden="true" />
                {title}
            </h3>
            {status === 'ok' ? children : (
                <p className={cn('text-muted-foreground', size === 'kiosk' ? 'text-body' : 'text-caption')}>
                    {status === 'unavailable' ? t('unavailable') : empty}
                </p>
            )}
        </section>
    );
};

const More: React.FC<{ count: number }> = ({ count }) => {
    const { t } = useTranslation('briefing');
    return count > 0 ? <li className="pt-1 text-caption text-muted-foreground">{t('more', { count })}</li> : null;
};

export const MorningBriefingView: React.FC<{
    briefing: MorningBriefing;
    size?: BriefingSize;
    /** Beside the heading: Dismiss, Refresh... */
    actions?: React.ReactNode;
    /** Shown as its own heading (false inside a dialog that names it). */
    heading?: boolean;
    /** h1 where the briefing is the page (/briefing), else h2. */
    titleAs?: 'h1' | 'h2';
}> = ({ briefing, size = 'regular', actions, heading = true, titleAs: Title = 'h2' }) => {
    const { t, i18n } = useTranslation(['briefing', 'spells']);
    const units = useUnits();
    const kiosk = size === 'kiosk';
    const { calendar, tasks, pantry, weather, beachDay, routines, summary } = briefing;
    const statuses = [calendar.status, tasks.status, pantry.status, weather.status, beachDay.status];
    const allOff = statuses.every((status) => status === 'off') && (!routines || routines.status !== 'ok');
    // The summary is written in Australian English on the server; other
    // languages read the parts below, which are translated.
    const english = (i18n.resolvedLanguage ?? i18n.language ?? 'en').startsWith('en');

    const lineText = kiosk ? 'text-[clamp(1.05rem,1.7vw,1.35rem)]' : 'text-body';
    const subText = kiosk ? 'text-body' : 'text-caption';
    const today = weather.today;
    const SkyIcon = today ? SKY_ICONS[today.sky] : CloudSun;
    const next = beachDay.next;

    return (
        <div className="min-w-0">
            {heading && (
                <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-3">
                        <Emblem name="dawn" className={cn('icon-glow shrink-0', kiosk ? 'h-10 w-10' : 'h-8 w-8')} />
                        <div className="min-w-0">
                            <Title className={cn('font-serif font-semibold leading-tight text-foreground', kiosk ? 'text-h1' : 'text-h2')}>{t('briefing:title')}</Title>
                            <p className={cn('capitalize text-muted-foreground', subText)}>{longDay(briefing.date)}</p>
                        </div>
                    </div>
                    {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
                </div>
            )}

            {allOff ? (
                <p className={cn(heading && 'mt-5', 'text-muted-foreground', lineText)}>{t('briefing:allOff')}</p>
            ) : (
                <>
                    {english && summary.text && (
                        <p className={cn(heading && 'mt-4', 'flex items-start gap-2 text-foreground', kiosk ? 'text-[clamp(1.15rem,2vw,1.6rem)] leading-snug' : 'text-body')}>
                            {summary.source === 'ai' && (
                                <Sparkles className={cn('mt-1 shrink-0 text-hearth', kiosk ? 'h-5 w-5' : 'h-4 w-4')} aria-label={t('briefing:summaryByAi')} />
                            )}
                            <span>{summary.text}</span>
                        </p>
                    )}

                    <div className={cn('mt-5 grid gap-x-8 gap-y-6', kiosk ? 'sm:grid-cols-2 xl:grid-cols-3' : 'sm:grid-cols-2')}>
                        {weather.status !== 'off' && (
                            <Section icon={SkyIcon} title={t('briefing:sections.weather')} status={weather.status === 'ok' && today ? 'ok' : 'unavailable'} empty="" size={size}>
                                {today && (
                                    <div>
                                        <p className="flex items-baseline gap-3">
                                            <span className={cn('font-serif font-semibold tabular-nums text-foreground', kiosk ? 'text-[clamp(2rem,3.4vw,2.8rem)]' : 'text-h1')}>
                                                {formatTemperature(today.tempMaxC, units)}
                                            </span>
                                            <span className={cn('tabular-nums text-muted-foreground', subText)}>
                                                {t('briefing:weather.low', { temp: formatTemperature(today.tempMinC, units) })}
                                            </span>
                                        </p>
                                        <p className={cn('mt-1 text-foreground', lineText)}>{t(`briefing:sky.${today.sky}`)}</p>
                                        <p className={cn('mt-1 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground', subText)}>
                                            <span className="inline-flex items-center gap-1"><Umbrella className="h-4 w-4" aria-hidden="true" />{t('briefing:weather.rain', { chance: today.rainChancePct })}</span>
                                            <span className="inline-flex items-center gap-1"><Wind className="h-4 w-4" aria-hidden="true" />{formatWind(today.windMaxKmh, units)}</span>
                                            {today.uvIndexMax !== null && <span>{t('briefing:weather.uv', { index: Math.round(today.uvIndexMax) })}</span>}
                                        </p>
                                    </div>
                                )}
                            </Section>
                        )}

                        {calendar.status !== 'off' && (
                            <Section icon={CalendarDays} title={t('briefing:sections.calendar')} status={calendar.status} empty={t('briefing:empty.calendar')} size={size}>
                                <ul className="space-y-2">
                                    {calendar.events.map((event) => (
                                        <li key={event.id} className="grid grid-cols-[auto_1fr] items-baseline gap-x-3">
                                            <span className={cn('whitespace-nowrap font-serif tabular-nums text-muted-foreground', subText)}>
                                                {event.allDay ? t('briefing:allDay') : formatTime(wallClock(event.start))}
                                            </span>
                                            <span className="min-w-0">
                                                <span className={cn('flex items-center gap-1.5 font-semibold text-foreground', lineText)}>
                                                    {event.birthday && <Cake className="h-4 w-4 shrink-0 text-hearth" aria-label={t('briefing:birthday')} />}
                                                    <span className="truncate">{event.title}</span>
                                                </span>
                                                {(event.location || event.people.length > 0) && (
                                                    <span className={cn('mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground', subText)}>
                                                        {event.location && <span className="inline-flex min-w-0 items-center gap-1"><MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span className="truncate">{event.location}</span></span>}
                                                        {event.people.map((person) => (
                                                            <span key={person.name} className="inline-flex items-center gap-1.5">
                                                                <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground" style={person.color ? { backgroundColor: person.color } : undefined} />
                                                                {person.name}
                                                            </span>
                                                        ))}
                                                    </span>
                                                )}
                                            </span>
                                        </li>
                                    ))}
                                    <More count={calendar.more} />
                                </ul>
                            </Section>
                        )}

                        {tasks.status !== 'off' && (
                            <Section icon={ListTodo} title={t('briefing:sections.tasks')} status={tasks.status} empty={t('briefing:empty.tasks')} size={size}>
                                <ul className="space-y-1.5">
                                    {tasks.items.map((task) => (
                                        <li key={task.id} className="flex min-w-0 items-baseline gap-2">
                                            <CheckCircle2 className={cn('h-4 w-4 shrink-0 translate-y-0.5', task.overdue ? 'text-danger' : 'text-muted-foreground')} aria-hidden="true" />
                                            <span className="min-w-0 flex-1">
                                                <span className={cn('block truncate text-foreground', lineText)}>{task.title}</span>
                                                {(task.overdue || task.people.length > 0) && (
                                                    <span className={cn('flex flex-wrap gap-x-3 text-muted-foreground', subText)}>
                                                        {task.overdue && <span className="font-semibold text-danger">{t('briefing:overdue')}</span>}
                                                        {task.people.length > 0 && <span>{task.people.join(', ')}</span>}
                                                    </span>
                                                )}
                                            </span>
                                        </li>
                                    ))}
                                    <More count={tasks.more} />
                                </ul>
                            </Section>
                        )}

                        {pantry.status !== 'off' && (
                            <Section icon={Refrigerator} title={t('briefing:sections.pantry')} status={pantry.status} empty={t('briefing:empty.pantry')} size={size}>
                                <ul className="space-y-1.5">
                                    {pantry.items.map((item) => (
                                        <li key={item.id} className="flex min-w-0 items-baseline justify-between gap-3">
                                            <span className={cn('min-w-0 truncate text-foreground', lineText)}>{item.name}</span>
                                            <span className={cn('shrink-0 whitespace-nowrap', subText, item.daysLeft === 0 ? 'font-semibold text-hearth' : 'text-muted-foreground')}>
                                                {t(`briefing:expires.${item.daysLeft === 0 ? 'today' : item.daysLeft === 1 ? 'tomorrow' : 'later'}`)}
                                            </span>
                                        </li>
                                    ))}
                                    <More count={pantry.more} />
                                </ul>
                            </Section>
                        )}

                        {beachDay.status !== 'off' && (
                            <Section icon={Waves} title={t('briefing:sections.beachDay')} status={beachDay.status} empty={t('briefing:empty.beachDay')} size={size}>
                                {next && (
                                    <div>
                                        <p className={cn('font-semibold capitalize text-foreground', lineText)}>{whenOf(next.date, t)}</p>
                                        <p className={cn('mt-0.5 text-muted-foreground', subText)}>
                                            {t('briefing:beach.facts', { temp: formatTemperature(next.tempMaxC, units), chance: next.rainChancePct, wind: formatWind(next.windMaxKmh, units) })}
                                        </p>
                                        {next.beach ? (
                                            <div className="mt-2">
                                                <p className={cn('font-serif font-semibold text-hearth', lineText)}>{next.beach.name}</p>
                                                <p className="mt-1 flex flex-wrap gap-1.5">
                                                    <span className={cn('rounded-full border px-2 py-0.5 text-micro font-semibold', SHELTER_TONE[next.beach.shelter])}>
                                                        {t(`spells:shelter.${next.beach.shelter}`)}
                                                    </span>
                                                    {next.beach.verdict && (
                                                        <span className={cn('rounded-full border px-2 py-0.5 text-micro font-semibold', VERDICT_TONE[next.beach.verdict])}>
                                                            {t(`spells:verdict.${next.beach.verdict}`)}
                                                        </span>
                                                    )}
                                                </p>
                                            </div>
                                        ) : (
                                            <p className={cn('mt-2 text-muted-foreground', subText)}>
                                                {t(next.favourites > 0 ? 'briefing:beach.noShelter' : 'briefing:beach.noFavourites')}
                                            </p>
                                        )}
                                        {next.waterQuality === 'post_rain_caution' && (
                                            <p className="mt-2 text-micro font-semibold text-warning">{t('spells:water.post_rain_caution')}</p>
                                        )}
                                    </div>
                                )}
                            </Section>
                        )}

                        {routines && (routines.status === 'ok' || routines.status === 'unavailable') && (
                            <Section icon={CalendarCheck2} title={t('briefing:sections.routines')} status={routines.status} empty="" size={size}>
                                <div className="space-y-2.5">
                                    {routines.binNight && routines.binNight.bins.length > 0 && (
                                        <div className="flex flex-wrap items-center gap-2 rounded-input border border-border/75 bg-surface-2/40 px-3 py-2">
                                            <Trash2 className="h-4 w-4 shrink-0 text-hearth" aria-hidden="true" />
                                            <span className={`font-semibold text-foreground ${subText}`}>
                                                {routines.binNight.binsOut
                                                    ? t('briefing:routines.binsOut')
                                                    : routines.binNight.phase === 'collection_today'
                                                        ? t('briefing:routines.binToday')
                                                        : routines.binNight.phase === 'tomorrow_night'
                                                            ? t('briefing:routines.binTomorrow')
                                                            : t('briefing:routines.binTonight')}
                                            </span>
                                            <span className={`text-muted-foreground ${subText}`}>
                                                {routines.binNight.bins.map((b) => b.name).join(', ')}
                                            </span>
                                        </div>
                                    )}
                                    {routines.pendingPinned.length > 0 && (
                                        <ul className="space-y-1.5">
                                            {routines.pendingPinned.map((item) => (
                                                <li key={item.id} className="flex min-w-0 items-baseline gap-2">
                                                    <CheckCircle2
                                                        className={cn(
                                                            'h-4 w-4 shrink-0 translate-y-0.5',
                                                            item.overdue ? 'text-warning' : 'text-muted-foreground',
                                                        )}
                                                        aria-hidden="true"
                                                    />
                                                    <span className="min-w-0 flex-1">
                                                        <span className={`block truncate text-foreground ${lineText}`}>
                                                            {item.name}
                                                            {item.slotKey === 'am' ? ` (${t('briefing:routines.slotAm')})`
                                                                : item.slotKey === 'pm' ? ` (${t('briefing:routines.slotPm')})`
                                                                    : item.slotKey === 'weekly' ? ` (${t('briefing:routines.slotWeekly')})`
                                                                        : ''}
                                                        </span>
                                                        {item.overdue && (
                                                            <span className={`block font-semibold text-warning ${subText}`}>
                                                                {t('briefing:routines.pastDue')}
                                                            </span>
                                                        )}
                                                    </span>
                                                </li>
                                            ))}
                                            <More count={routines.more} />
                                        </ul>
                                    )}
                                </div>
                            </Section>
                        )}
                    </div>
                </>
            )}
        </div>
    );
};

export default MorningBriefingView;
