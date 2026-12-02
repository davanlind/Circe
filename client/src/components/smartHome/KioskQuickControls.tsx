import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Emblem } from '../ui/Emblem';
import { SECTION_EMBLEMS } from '../../design/sectionEmblems';
import { useSmartHome } from '../../lib/smartHome';
import { cn } from '../../lib/utils';
import { DeviceControls } from './DeviceControls';
import { DemoLabel, EmptyHouse, OfflineNotice } from './HouseNotices';

/**
 * The Kiosk's Smart Home Quick Controls: the pinned devices, one tap away.
 * Switched on and off with the other Kiosk cards in Settings. In the night
 * quiet hours the controls keep working, without their glow.
 */
const KioskQuickControls: React.FC<{ quiet: boolean; className?: string }> = ({ quiet, className }) => {
    const { t } = useTranslation('smartHome');
    const feed = useSmartHome();
    const connection = feed.status?.connection;
    // Nothing to say before the first answer.
    if (!connection && !feed.error) return null;
    const pinned = feed.entities.filter((entity) => entity.pinToKiosk);

    return (
        <section className={cn(className, quiet && 'smart-quiet')} aria-label={t('kiosk.title')}>
            <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                <h2 className="flex items-center gap-2.5 font-serif text-h2">
                    <Emblem name={SECTION_EMBLEMS['/smart-home']} className="icon-glow h-7 w-7" /> {t('kiosk.title')}
                </h2>
                <DemoLabel feed={feed} short />
                {connection && connection !== 'unconfigured' && (
                    <Link to="/smart-home" className="focus-circe-gold ml-auto rounded-input px-2 py-2 text-caption font-semibold text-muted-foreground underline-offset-4 hover:underline">
                        {t('kiosk.all')}
                    </Link>
                )}
            </div>
            <OfflineNotice feed={feed} className={pinned.length > 0 ? 'mb-4' : undefined} />
            {connection === 'unconfigured' ? (
                <EmptyHouse feed={feed} reason="unconfigured" compact />
            ) : pinned.length > 0 ? (
                <DeviceControls
                    entities={pinned}
                    feed={feed}
                    inset
                    tilesClassName="grid-cols-[repeat(auto-fill,minmax(13.25rem,1fr))]"
                />
            ) : connection ? (
                <EmptyHouse feed={feed} reason={feed.entities.length > 0 ? 'nothingPinned' : 'nothingChosen'} compact />
            ) : null}
        </section>
    );
};

export default KioskQuickControls;
