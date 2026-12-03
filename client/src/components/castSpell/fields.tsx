import React from 'react';

/** A solid well: 16px text, so that iPhones do not zoom into it. */
export const WELL = 'spell-well focus-circe-gold';

export const Labelled: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
    <label className="block">
        <span className="mb-1 block text-micro font-medium text-muted-foreground">{label}</span>
        {children}
    </label>
);
