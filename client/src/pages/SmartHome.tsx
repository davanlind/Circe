import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Loader2, Settings2 } from 'lucide-react';
import { Button, Card, CardContent } from '../components/ui';
import { Emblem } from '../components/ui/Emblem';
import { SECTION_EMBLEMS } from '../design/sectionEmblems';
import { DeviceControls } from '../components/smartHome/DeviceControls';
import { DemoLabel, EmptyHouse, OfflineNotice, useIsParent } from '../components/smartHome/HouseNotices';
import { useSmartHome } from '../lib/smartHome';
import { byRoom, isGlowing } from '../lib/smartHomeState';
import { cn } from '../lib/utils';

/**
 * Circe Smart Home: the household's Home Assistant devices, room by room.
 * Every member may use them; parents choose them in Settings. The states are
 * live: a light switched at the wall is lit here the same moment.
 */

const LIGHTS_UP = ['light', 'switch', 'climate'];

const SmartHome: React.FC = () => {
    const { t } = useTranslation('smartHome');
    const feed = useSmartHome();
    const isParent = useIsParent();
    const rooms = useMemo(() => byRoom(feed.entities), [feed.entities]);
    const connection = feed.status?.connection;
    const loading = feed.status === null && !feed.error;

    return (
        <div className="mx-auto max-w-4xl space-y-6 xl:max-w-6xl">
            <div className="flex flex-wrap items-center gap-4">
                <span className="section-tile flex h-16 w-16 shrink-0 items-center justify-center rounded-[1.25rem]">
                    <Emblem name={SECTION_EMBLEMS['/smart-home']} className="icon-glow h-10 w-10" />
                </span>
                <div className="min-w-0 flex-1 basis-52">
                    <h1 className="font-serif text-h1 text-foreground">{t('page.title')}</h1>
                    <p className="text-body text-muted-foreground">{t('page.subtitle')}</p>
                    {connection && connection !== 'unconfigured' && !feed.demo && (
                        <p className="mt-1 flex items-center gap-2 text-micro text-muted-foreground">
                            <span className={cn('h-2 w-2 rounded-full', connection === 'online' && !feed.error ? 'bg-success' : connection === 'connecting' ? 'bg-hearth' : 'bg-danger')} aria-hidden="true" />
                            {t(`connection.${feed.error ? 'offline' : connection}`)}
                        </p>
                    )}
                </div>
                {isParent && connection !== undefined && connection !== 'unconfigured' && (!feed.demo || Boolean(import.meta.env.VITE_DEMO)) && (
                    <Link to="/settings#smart-home">
                        <Button type="button" variant="secondary"><Settings2 className="mr-2 h-4 w-4" aria-hidden="true" />{t('page.choose')}</Button>
                    </Link>
                )}
            </div>

            <DemoLabel feed={feed} />

            {(feed.error || (connection && !['online', 'unconfigured'].includes(connection))) && (
                <Card><CardContent className="p-4 md:p-5"><OfflineNotice feed={feed} /></CardContent></Card>
            )}

            {loading && (
                <div className="flex justify-center py-16 text-muted-foreground" role="status" aria-label={t('page.loading')}>
                    <Loader2 className="h-8 w-8 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                </div>
            )}

            {connection === 'unconfigured' && (
                <Card><CardContent className="p-6"><EmptyHouse feed={feed} reason="unconfigured" /></CardContent></Card>
            )}
            {connection && connection !== 'unconfigured' && feed.entities.length === 0 && (
                <Card><CardContent className="p-6"><EmptyHouse feed={feed} reason="nothingChosen" /></CardContent></Card>
            )}

            {connection !== 'unconfigured' && rooms.map((room) => {
                const on = room.entities.filter((entity) => LIGHTS_UP.includes(entity.domain) && isGlowing(entity.state)).length;
                return (
                    <section key={room.name ?? ''} aria-label={room.name ?? t('page.noRoom')} className="space-y-3">
                        <div className="flex items-baseline gap-3">
                            <h2 className="min-w-0 truncate font-serif text-h2 text-foreground">{room.name ?? t('page.noRoom')}</h2>
                            {on > 0 && <span className="shrink-0 text-caption text-hearth">{t('page.on', { count: on })}</span>}
                            <span className="h-px flex-1 bg-gradient-to-r from-hearth/40 to-transparent" aria-hidden="true" />
                        </div>
                        <DeviceControls entities={room.entities} feed={feed} />
                    </section>
                );
            })}
        </div>
    );
};

export default SmartHome;
