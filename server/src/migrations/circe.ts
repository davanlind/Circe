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
    {
        // Circe Spells (lib/spells, lib/beachDay): the household's automation
        // rules, every time one was cast, and its Favourite Beaches.
        //
        // spell_rules: user_id is the family. config holds the trigger's
        // thresholds (°C, km/h, %, days ahead) and the to-do title; the
        // cooldown keeps a rule quiet for that many hours after a cast.
        //
        // spell_casts: one row per cast. (rule_id, occurrence_key) is unique
        // for real casts, so the same rain day or beach day is announced, and
        // its to-do added, once only, even if two evaluations overlap. Test
        // casts ("Test Rule Now") never add a to-do and expire in minutes.
        // A banner is dismissed for the whole family.
        //
        // favourite_beaches: facing_direction is where the beach looks out to
        // sea, for the wind-shelter ranking; popularity_tier drives the crowd
        // estimate. created_by / dismissed_by name the account (D / M).
        id: 'circe/0004-spells-and-beaches',
        statements: [
            `CREATE TABLE spell_rules (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                enabled BOOLEAN NOT NULL DEFAULT true,
                name VARCHAR(120) NOT NULL,
                trigger_type VARCHAR(30) NOT NULL CHECK (trigger_type IN ('rain', 'heat', 'cold', 'wind', 'pantry_expiring', 'beach_day')),
                config JSONB NOT NULL DEFAULT '{}'::jsonb,
                action_type VARCHAR(20) NOT NULL DEFAULT 'banner' CHECK (action_type IN ('banner', 'task', 'banner_and_task')),
                cooldown_hours INTEGER NOT NULL DEFAULT 12 CHECK (cooldown_hours BETWEEN 0 AND 720),
                last_triggered_at TIMESTAMPTZ,
                created_by UUID REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )`,
            'CREATE INDEX idx_spell_rules_user ON spell_rules(user_id)',
            `CREATE TABLE spell_casts (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                rule_id UUID REFERENCES spell_rules(id) ON DELETE CASCADE,
                rule_name VARCHAR(120) NOT NULL,
                trigger_type VARCHAR(30) NOT NULL,
                occurrence_key VARCHAR(80) NOT NULL,
                day DATE,
                details JSONB NOT NULL DEFAULT '{}'::jsonb,
                show_banner BOOLEAN NOT NULL DEFAULT true,
                is_test BOOLEAN NOT NULL DEFAULT false,
                task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
                cast_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                expires_at TIMESTAMPTZ NOT NULL,
                dismissed_at TIMESTAMPTZ,
                dismissed_by UUID REFERENCES users(id) ON DELETE SET NULL
            )`,
            'CREATE UNIQUE INDEX idx_spell_casts_once ON spell_casts(rule_id, occurrence_key) WHERE is_test = false',
            'CREATE INDEX idx_spell_casts_active ON spell_casts(user_id, expires_at)',
            `CREATE TABLE favourite_beaches (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name VARCHAR(120) NOT NULL,
                region VARCHAR(120),
                facing_direction VARCHAR(2) NOT NULL CHECK (facing_direction IN ('N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW')),
                vibe_notes TEXT,
                popularity_tier VARCHAR(20) NOT NULL DEFAULT 'local_favourite' CHECK (popularity_tier IN ('hidden_gem', 'local_favourite', 'popular_hub')),
                epa_site_slug VARCHAR(120),
                custom_link TEXT,
                created_by UUID REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )`,
            'CREATE INDEX idx_favourite_beaches_user ON favourite_beaches(user_id)',
        ],
    },
    {
        // Smart Home Hub (services/smartHome): the Home Assistant entities the
        // household chose to see in Circe. user_id is the family; the link to
        // Home Assistant itself stays in `integrations`. label and room are the
        // household's own words (NULL shows Home Assistant's name, and no
        // room); pin_to_kiosk puts it on the Kiosk's Quick Controls. States are
        // never stored: the server keeps them in memory, live.
        id: 'circe/0005-smart-home-entities',
        statements: [
            `CREATE TABLE smart_home_entities (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                entity_id VARCHAR(255) NOT NULL CHECK (entity_id ~ '^(light|switch|scene|script|lock|binary_sensor|camera|climate)[.][a-z0-9_]+$'),
                label VARCHAR(80),
                room VARCHAR(60),
                display_order INTEGER NOT NULL DEFAULT 0,
                pin_to_kiosk BOOLEAN NOT NULL DEFAULT false,
                created_by UUID REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                UNIQUE (user_id, entity_id)
            )`,
        ],
    },
    {
        // Where each Favourite Beach is (lib/beachConditions), for its own live
        // weather and sea. Both or neither; NULL until the beach is looked up
        // or its location typed in, and home's forecast stands in until then.
        id: 'circe/0006-beach-coordinates',
        statements: [
            `ALTER TABLE favourite_beaches
                ADD COLUMN latitude DOUBLE PRECISION CHECK (latitude BETWEEN -90 AND 90),
                ADD COLUMN longitude DOUBLE PRECISION CHECK (longitude BETWEEN -180 AND 180),
                ADD CONSTRAINT favourite_beaches_location_whole CHECK ((latitude IS NULL) = (longitude IS NULL))`,
        ],
    },
    {
        // Circe Morning Briefing (services/briefing): the household's settings,
        // one row per family (user_id is the owner). No row means the defaults:
        // on, 07:00, every section, no push and no Gemini summary.
        //
        // send_time is wall-clock "HH:mm" in the family's zone (users.timezone,
        // else Australia/Melbourne). last_sent_date is the day of the last daily
        // push, claimed by an UPDATE ... WHERE last_sent_date < today before the
        // push goes out, so a restart or two overlapping passes never send it
        // twice. dismissed_date is the day someone tapped "Dismiss for today" on
        // the Kiosk (the whole family's card, like a spell banner).
        id: 'circe/0007-morning-briefing',
        statements: [
            `CREATE TABLE morning_briefing_settings (
                user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                enabled BOOLEAN NOT NULL DEFAULT true,
                send_time VARCHAR(5) NOT NULL DEFAULT '07:00' CHECK (send_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
                include_calendar BOOLEAN NOT NULL DEFAULT true,
                include_tasks BOOLEAN NOT NULL DEFAULT true,
                include_pantry BOOLEAN NOT NULL DEFAULT true,
                include_weather BOOLEAN NOT NULL DEFAULT true,
                include_beach_day BOOLEAN NOT NULL DEFAULT true,
                push_enabled BOOLEAN NOT NULL DEFAULT false,
                ai_summary_enabled BOOLEAN NOT NULL DEFAULT false,
                last_sent_date DATE,
                dismissed_date DATE,
                dismissed_by UUID REFERENCES users(id) ON DELETE SET NULL,
                updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )`,
        ],
    },
    {
        // Pinned Notes (lib/sharedNotes): a Shared Note (family_posts, core
        // migration 026, untouched) pinned to the wall Kiosk. Any member pins or
        // takes one down with one tap; pinned_at orders the Kiosk card, most
        // recently pinned first, and pinned_by names who did it (D / M). Both
        // are NULL while the note is not pinned.
        id: 'circe/0008-pinned-notes',
        statements: [
            `ALTER TABLE family_posts
                ADD COLUMN pinned_to_kiosk BOOLEAN NOT NULL DEFAULT false,
                ADD COLUMN pinned_at TIMESTAMPTZ,
                ADD COLUMN pinned_by UUID REFERENCES users(id) ON DELETE SET NULL,
                ADD CONSTRAINT family_posts_pinned_whole CHECK (pinned_to_kiosk = (pinned_at IS NOT NULL))`,
            'CREATE INDEX idx_family_posts_pinned ON family_posts(user_id, pinned_at DESC) WHERE pinned_to_kiosk',
        ],
    },
    {
        // Circe Daily Routines, Pet Care & Bin Night Tracker (services/routines):
        // 100% local, zero-AI household routines, pet care check-ins, and council
        // bin rotation schedules. Daily/weekly resets and fortnightly alternation
        // are computed in the household's configured TZ (users.timezone, else
        // process.env.TZ, else Australia/Melbourne).
        id: 'circe/0009-daily-routines-and-bins',
        statements: [
            `CREATE TABLE circe_routines (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name VARCHAR(100) NOT NULL,
                category VARCHAR(20) NOT NULL DEFAULT 'home' CHECK (category IN ('pet', 'home', 'habit')),
                icon VARCHAR(40) NOT NULL DEFAULT 'check-circle',
                schedule_type VARCHAR(20) NOT NULL DEFAULT 'daily' CHECK (schedule_type IN ('daily', 'twice_daily', 'weekly')),
                weekly_weekday INTEGER CHECK (weekly_weekday BETWEEN 1 AND 7),
                due_by_time VARCHAR(5) CHECK (due_by_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
                due_by_time_pm VARCHAR(5) CHECK (due_by_time_pm ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
                pin_to_kiosk BOOLEAN NOT NULL DEFAULT true,
                sort_order INTEGER NOT NULL DEFAULT 0,
                archived BOOLEAN NOT NULL DEFAULT false,
                created_by UUID REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )`,
            'CREATE INDEX idx_circe_routines_user ON circe_routines(user_id, archived, sort_order)',
            `CREATE TABLE circe_routine_logs (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                routine_id UUID NOT NULL REFERENCES circe_routines(id) ON DELETE CASCADE,
                slot_key VARCHAR(16) NOT NULL CHECK (slot_key IN ('daily', 'am', 'pm', 'weekly')),
                local_date DATE NOT NULL,
                completed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
                completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                UNIQUE (routine_id, slot_key, local_date)
            )`,
            'CREATE INDEX idx_circe_routine_logs_lookup ON circe_routine_logs(user_id, local_date DESC)',
            `CREATE TABLE circe_bin_schedules (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name VARCHAR(80) NOT NULL,
                lid_color VARCHAR(16) NOT NULL CHECK (lid_color IN ('red', 'yellow', 'green', 'purple')),
                collection_weekday INTEGER NOT NULL CHECK (collection_weekday BETWEEN 1 AND 7),
                cadence VARCHAR(16) NOT NULL CHECK (cadence IN ('weekly', 'fortnightly')),
                anchor_date DATE,
                sort_order INTEGER NOT NULL DEFAULT 0,
                archived BOOLEAN NOT NULL DEFAULT false,
                created_by UUID REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT circe_bin_schedules_anchor_required CHECK (cadence = 'weekly' OR anchor_date IS NOT NULL)
            )`,
            'CREATE INDEX idx_circe_bin_schedules_user ON circe_bin_schedules(user_id, archived, sort_order)',
            `CREATE TABLE circe_bin_logs (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                collection_date DATE NOT NULL,
                completed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
                completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                UNIQUE (user_id, collection_date)
            )`,
            'CREATE INDEX idx_circe_bin_logs_user_date ON circe_bin_logs(user_id, collection_date DESC)',
        ],
    },
];
