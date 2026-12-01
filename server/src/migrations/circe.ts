// Circe's own schema changes, in the 'circe/' namespace, run after the
// upstream OpenFamily list (registry.ts) by db.ts. Circe is a fork: keeping its
// migrations apart means an upstream 'core/' migration merged later never
// collides with one of these. Same rules as registry.ts: append only, never
// edit or reuse an id once shipped.

import type { Migration } from './runner';

export const circeMigrations: readonly Migration[] = [
    {
        // The live overhead flight tracker (lib/flightTracker): enabled switch,
        // home coordinates and Kiosk alert radius, as JSON text on the family
        // owner's row like disabled_modules. NULL means the defaults.
        id: 'circe/0001-flight-tracker',
        statements: [
            'ALTER TABLE users ADD COLUMN flight_tracker TEXT',
        ],
    },
    {
        // Household preferences (lib/householdPreferences): currency, units,
        // clock and date order, Kiosk cards and night quiet hours, as JSON
        // text on the family owner's row. NULL means the Australian defaults.
        id: 'circe/0002-household-preferences',
        statements: [
            'ALTER TABLE users ADD COLUMN household_prefs TEXT',
        ],
    },
];
