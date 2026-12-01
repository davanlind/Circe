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
    {
        // Smart Restock (lib/restock): every purchase the family records, from
        // an applied receipt, a product added or restocked in the pantry, or a
        // shopping item ticked off, plus 'consumed' when a pantry product runs
        // out. user_id is the family. normalized_name groups the purchases of one
        // product ("milk"); display_name is how it was last written. Snoozing or
        // dismissing a suggestion marks the product's latest purchase row, so
        // the next purchase starts a fresh cycle. recorded_by is the account that
        // recorded it (D / M attribution), kept when that account leaves.
        id: 'circe/0003-pantry-purchase-history',
        statements: [
            `CREATE TABLE pantry_purchase_history (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                normalized_name VARCHAR(120) NOT NULL,
                display_name VARCHAR(255) NOT NULL,
                category VARCHAR(30),
                location VARCHAR(20),
                quantity DECIMAL(10, 3),
                unit VARCHAR(50),
                unit_price DECIMAL(10, 2),
                store VARCHAR(100),
                event VARCHAR(10) NOT NULL DEFAULT 'purchased' CHECK (event IN ('purchased', 'consumed')),
                source VARCHAR(10) NOT NULL CHECK (source IN ('receipt', 'pantry', 'shopping')),
                occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                snoozed_until TIMESTAMPTZ,
                dismissed_at TIMESTAMPTZ,
                recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )`,
            'CREATE INDEX idx_pantry_purchase_history_item ON pantry_purchase_history(user_id, normalized_name, occurred_at DESC)',
        ],
    },
];
