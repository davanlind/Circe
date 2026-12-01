import React from 'react';
import { CloudRain, Thermometer, Snowflake, Wind } from 'lucide-react';
import type { SpellTriggerType } from '@openfamily/shared';
import { Emblem } from '../ui/Emblem';
import { cn } from '../../lib/utils';

/**
 * The mark of a spell: the pantry's amphora and the beach's sun over the
 * waves are emblems; the weather spells keep the Kiosk weather card's line
 * icons, in hearth gold.
 */
export const SpellIcon: React.FC<{ trigger: SpellTriggerType; className?: string }> = ({ trigger, className }) => {
    const size = cn('icon-glow shrink-0', className);
    switch (trigger) {
        case 'beach_day': return <Emblem name="sunOverWaves" className={size} />;
        case 'pantry_expiring': return <Emblem name="amphora" className={size} />;
        case 'rain': return <CloudRain className={cn(size, 'text-hearth')} aria-hidden="true" />;
        case 'heat': return <Thermometer className={cn(size, 'text-hearth')} aria-hidden="true" />;
        case 'cold': return <Snowflake className={cn(size, 'text-hearth')} aria-hidden="true" />;
        default: return <Wind className={cn(size, 'text-hearth')} aria-hidden="true" />;
    }
};

export default SpellIcon;
