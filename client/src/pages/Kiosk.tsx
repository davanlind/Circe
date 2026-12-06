import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
    Maximize2, Minimize2, X, MapPin,
    Settings as SettingsIcon, Check, Undo2, Search,
    Sun, Moon, CloudSun, CloudMoon, Cloud, CloudFog, CloudDrizzle, CloudRain, CloudSnow, CloudLightning,
} from 'lucide-react';
import { api } from '../lib/api';
import { useWebSocketUpdates } from '../hooks/useWebSocketUpdates';
import { useAuth } from '../contexts/AuthContext';
import RestockDueStrip from '../components/pantry/RestockDueStrip';
import SpellBanner from '../components/spells/SpellBanner';
import KioskQuickControls from '../components/smartHome/KioskQuickControls';
import KioskMorningBriefing from '../components/briefing/KioskMorningBriefing';
import KioskPinnedNotes, { hasPinnedNotes, usePinnedNotes } from '../components/notes/KioskPinnedNotes';
import KioskRoutinesCard, { hasKioskRoutines, useKioskRoutines } from '../components/routines/KioskRoutinesCard';
import { CastSpellButton } from '../components/castSpell/CastSpellButton';
import { useCastSpell } from '../contexts/CastSpellContext';
import { useHouseholdPreferences } from '../contexts/HouseholdPreferencesContext';
import { formatHour, formatTime, intlLocale, weekStartsOn } from '../i18n/format';
import { cn } from '../lib/utils';
import { formatKitchenQuantity, toTemperature } from '../lib/units';
import { isQuietTime } from '../lib/quietHours';
import FamilyNotes, { type FamilyNote } from '../components/app/FamilyNotes';
import KioskScreensaver, { type ScreensaverStyle } from '../components/app/KioskScreensaver';
import { Emblem } from '../components/ui/Emblem';
import { SECTION_EMBLEMS } from '../design/sectionEmblems';
import { FlightOverlay } from '../components/flights/FlightOverlay';
import { useFlights } from '../lib/flights';

interface Member { id: string; name: string; color: string }
interface Appointment { id: string; occurrence_id?: string; title: string; start_time: string; end_time?: string; location?: string; family_members_data?: Member[] }
interface Task { id: string; title: string; is_completed: boolean; priority?: string; due_date?: string; points?: number; assigned_to_members?: Member[] }
interface MealPlan { id: string; date: string; meal_type: string; custom_meal?: string; recipe?: { name: string } }
interface PlanningEntry { id: string; family_member_name: string; family_member_color: string; schedule_type: string; title: string; day_of_week: number; start_time: string; end_time: string; location?: string }
interface ShoppingItem { id: string; name: string; quantity?: number; unit?: string; is_checked: boolean }

const MEAL_ORDER = ['Petit-déjeuner', 'Déjeuner', 'Dîner', 'Snack'];

const isoDay = (d: Date) => ((d.getDay() + 6) % 7) + 1; // Mon=1 … Sun=7
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (iso: string) => formatTime(iso);

// ── Per-device kiosk settings (localStorage — the right scope for a wall display) ──

interface KioskLocation { name: string; lat: number; lon: number }
interface KioskSettings {
    location: KioskLocation | null;
    photoBackground: boolean;
    /** Minutes without a touch before the screensaver starts; 0 = never. */
    screensaverMinutes: number;
    screensaverStyle: ScreensaverStyle;
}

// The delays offered in the display settings, in minutes; 0 is "off".
const SCREENSAVER_DELAYS = [0, 1, 5, 15, 30, 60];

const SETTINGS_KEY = 'openfamily.kioskSettings';

// The temperature unit used to be chosen here, per device; it is the
// household's now (Settings > Household units), like every other unit.
const loadKioskSettings = (): KioskSettings => {
    try {
        const raw = localStorage.getItem(SETTINGS_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as Partial<KioskSettings>;
            const loc = parsed.location;
            return {
                location: loc && typeof loc.lat === 'number' && typeof loc.lon === 'number' && typeof loc.name === 'string' ? loc : null,
                photoBackground: Boolean(parsed.photoBackground),
                screensaverMinutes: SCREENSAVER_DELAYS.includes(parsed.screensaverMinutes as number)
                    ? (parsed.screensaverMinutes as number)
                    : 0,
                screensaverStyle: parsed.screensaverStyle === 'clock' ? 'clock' : 'photos',
            };
        }
    } catch { /* corrupted settings → defaults */ }
    return {
        location: null,
        photoBackground: false,
        screensaverMinutes: 0,
        screensaverStyle: 'photos',
    };
};

// ── Weather (Open-Meteo, no API key, public CORS — also works in the static demo) ──

interface WeatherHour { time: string; temp: number; code: number }
interface WeatherState { temp: number; code: number; isDay: boolean; min: number; max: number; hours: WeatherHour[] }

// Open-Meteo answers in Celsius and the display converts (lib/units.ts
// toTemperature): switching units needs no new request.

/** The side cards in the order the Kiosk shows them, and how many columns they take without the schedule. */
const SIDE_COLUMNS: Record<number, string> = { 1: 'lg:grid-cols-1', 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-2' };

// WMO weather codes → lucide icon
const weatherIcon = (code: number, isDay: boolean, className: string): React.ReactElement => {
    if (code === 0) return isDay ? <Sun className={className} /> : <Moon className={className} />;
    if (code === 1 || code === 2) return isDay ? <CloudSun className={className} /> : <CloudMoon className={className} />;
    if (code === 45 || code === 48) return <CloudFog className={className} />;
    if (code >= 51 && code <= 57) return <CloudDrizzle className={className} />;
    if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return <CloudRain className={className} />;
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return <CloudSnow className={className} />;
    if (code >= 95) return <CloudLightning className={className} />;
    return <Cloud className={className} />;
};

const fetchWeather = async (loc: KioskLocation): Promise<WeatherState> => {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}`
        + '&current=temperature_2m,weather_code,is_day'
        + '&hourly=temperature_2m,weather_code'
        + '&daily=temperature_2m_max,temperature_2m_min'
        + '&forecast_days=2&timezone=auto';
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const d = await resp.json() as {
        current: { temperature_2m: number; weather_code: number; is_day: number };
        hourly: { time: string[]; temperature_2m: number[]; weather_code: number[] };
        daily: { temperature_2m_max: number[]; temperature_2m_min: number[] };
    };
    // hourly.time is local to the location (timezone=auto) — a kiosk lives in the
    // same timezone as its location, so comparing against the device clock is fine.
    const now = new Date();
    const hours: WeatherHour[] = [];
    for (let i = 0; i < d.hourly.time.length && hours.length < 4; i++) {
        if (new Date(d.hourly.time[i]) > now) {
            hours.push({ time: d.hourly.time[i], temp: d.hourly.temperature_2m[i], code: d.hourly.weather_code[i] });
        }
    }
    return {
        temp: d.current.temperature_2m,
        code: d.current.weather_code,
        isDay: d.current.is_day === 1,
        min: d.daily.temperature_2m_min[0],
        max: d.daily.temperature_2m_max[0],
        hours,
    };
};

interface GeoResult { id: number; name: string; latitude: number; longitude: number; admin1?: string; country?: string }

// ── Photo background layer (gentle crossfade on mount) ──

const PhotoLayer: React.FC<{ url: string }> = ({ url }) => {
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        // Double rAF so the opacity-0 frame is painted before the transition starts.
        let raf2 = 0;
        const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setVisible(true)); });
        return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
    }, []);
    return (
        <div
            className="absolute inset-0 bg-cover bg-center transition-opacity duration-1000 ease-in-out"
            style={{ backgroundImage: `url(${url})`, opacity: visible ? 1 : 0 }}
        />
    );
};

const Kiosk: React.FC = () => {
    const { t, i18n } = useTranslation(['kiosk', 'meals', 'notes', 'common', 'household']);
    const { isModuleEnabled } = useAuth();
    // Family-wide: units, which cards show, night quiet hours (Settings).
    const { preferences } = useHouseholdPreferences();
    const { units } = preferences;
    const { cards, quietHours } = preferences.kiosk;
    // Circe: Shared Notes pinned to the Kiosk, live over the WebSocket.
    const pinnedNotes = usePinnedNotes(cards.pinnedNotes);
    // Circe: Daily Routines & Bin Night Tracker, live over the WebSocket.
    const kioskRoutines = useKioskRoutines(cards.routines);
    const [now, setNow] = useState(new Date());
    const [appointments, setAppointments] = useState<Appointment[]>([]);
    const [tasks, setTasks] = useState<Task[]>([]);
    const [meals, setMeals] = useState<MealPlan[]>([]);
    const [planning, setPlanning] = useState<PlanningEntry[]>([]);
    const [shopping, setShopping] = useState<ShoppingItem[]>([]);
    const [notes, setNotes] = useState<FamilyNote[]>([]);
    const [isFullscreen, setIsFullscreen] = useState(false);

    // Per-device settings + weather + photo background
    const [settings, setSettings] = useState<KioskSettings>(loadKioskSettings);
    const [settingsOpen, setSettingsOpen] = useState(false);
    // Someone talking to Circe: no screensaver, and the night dimming lifts.
    const { open: castSpellOpen } = useCastSpell();
    const [weather, setWeather] = useState<WeatherState | null>(null);
    const [photos, setPhotos] = useState<{ id: number; url: string }[]>([]);
    const photosRef = useRef(photos);
    photosRef.current = photos;
    // True while the screensaver covers the display
    const [idle, setIdle] = useState(false);

    // City search (settings overlay)
    const [citySearch, setCitySearch] = useState('');
    const [cityResults, setCityResults] = useState<GeoResult[]>([]);
    const [searchingCity, setSearchingCity] = useState(false);

    // Tap-to-complete confirmations ("✓ done — undo", visible ~5s)
    const [doneTasks, setDoneTasks] = useState<{ id: string; title: string }[]>([]);
    const [doneShopping, setDoneShopping] = useState<{ id: string; name: string }[]>([]);
    const [dismissedNotes, setDismissedNotes] = useState<{ id: string; content: string }[]>([]);
    const noteTimers = useRef(new Map<string, number>());

    // The aircraft around home (server/src/lib/flightTracker), asked every
    // 10 s while the Kiosk is on screen: the flyover layer draws the closest
    // within its radius (8 km), the veil and banner those in the alert zone.
    // A test flyover from the Flights page arrives over the WebSocket.
    const flights = useFlights('browse');

    // Live clock (updates every 15s — enough to flip the minute)
    useEffect(() => {
        const id = setInterval(() => setNow(new Date()), 15_000);
        return () => clearInterval(id);
    }, []);

    const loadAll = async () => {
        const today = new Date();
        // Naive local bounds — appointment times are stored as local
        // "YYYY-MM-DDTHH:mm:ss" strings, so the window must not be UTC.
        const start = `${ymd(today)}T00:00:00`;
        const end = `${ymd(today)}T23:59:59`;
        const weekStart = new Date(today);
        weekStart.setDate(today.getDate() - ((today.getDay() - weekStartsOn() + 7) % 7));
        try {
            const [apptRes, taskRes, mealRes, planRes, shopRes, notesRes] = await Promise.all([
                api.get<{ success: boolean; data: Appointment[] }>(`/api/appointments?start_date=${start}&end_date=${end}`),
                api.get<{ success: boolean; data: Task[] }>('/api/tasks'),
                api.get<{ success: boolean; data: MealPlan[] }>(`/api/meal-plans?start_date=${ymd(today)}&end_date=${ymd(today)}`),
                api.get<{ success: boolean; data: PlanningEntry[] }>(`/api/planning?week_start=${ymd(weekStart)}`),
                api.get<{ success: boolean; data: ShoppingItem[] }>('/api/shopping'),
                api.get<{ success: boolean; data: FamilyNote[] }>('/api/notes'),
            ]);
            if (apptRes.success) setAppointments(apptRes.data);
            if (taskRes.success) setTasks(taskRes.data);
            if (mealRes.success) setMeals(mealRes.data);
            if (planRes.success) setPlanning(planRes.data);
            if (shopRes.success) setShopping(shopRes.data);
            if (notesRes.success) setNotes(notesRes.data);
        } catch (e) {
            console.error('Kiosk load error:', e);
        }
    };

    useEffect(() => {
        void loadAll();
        const id = setInterval(() => void loadAll(), 60_000); // refresh every minute
        return () => clearInterval(id);
    }, []);
    useWebSocketUpdates('appointments', () => void loadAll());
    useWebSocketUpdates('tasks', () => void loadAll());
    useWebSocketUpdates('meal-plans', () => void loadAll());
    useWebSocketUpdates('planning', () => void loadAll());
    useWebSocketUpdates('shopping', () => void loadAll());
    useWebSocketUpdates('notes', () => void loadAll());

    // Persist per-device settings
    useEffect(() => {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    }, [settings]);

    // Weather — refresh every 30 min; on failure hide the card, retry next cycle
    useEffect(() => {
        const loc = settings.location;
        if (!loc) { setWeather(null); return; }
        const load = () => { fetchWeather(loc).then(setWeather).catch(() => setWeather(null)); };
        load();
        const id = setInterval(load, 30 * 60_000);
        return () => clearInterval(id);
    }, [settings.location]);

    // Screensaver: starts after the chosen time without a touch, a key or a
    // mouse movement. The open settings overlay or Cast a Spell counts as
    // someone being there (Cast a Spell closes by itself after three minutes).
    useEffect(() => {
        const delay = settings.screensaverMinutes * 60_000;
        if (!delay || idle || settingsOpen || castSpellOpen) return undefined;
        let last = Date.now();
        const seen = () => { last = Date.now(); };
        const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
        events.forEach((name) => window.addEventListener(name, seen, { passive: true }));
        const id = window.setInterval(() => { if (Date.now() - last >= delay) setIdle(true); }, 5_000);
        return () => {
            window.clearInterval(id);
            events.forEach((name) => window.removeEventListener(name, seen));
        };
    }, [settings.screensaverMinutes, idle, settingsOpen, castSpellOpen]);

    // Immich photo background — new photo every ~2 min, crossfaded.
    // Errors (no integration, demo mode, server down) silently keep the plain background.
    useEffect(() => {
        if (!settings.photoBackground) {
            setPhotos((prev) => { prev.forEach((p) => URL.revokeObjectURL(p.url)); return []; });
            return;
        }
        // Hidden behind the screensaver, which asks for its own photos.
        if (idle) return;
        const loadPhoto = async () => {
            try {
                const blob = await api.getBlob('/api/integrations/immich/photo');
                const url = URL.createObjectURL(blob);
                setPhotos((prev) => {
                    const next = [...prev, { id: Date.now(), url }];
                    while (next.length > 2) URL.revokeObjectURL(next.shift()!.url);
                    return next;
                });
            } catch { /* graceful fallback to the plain background */ }
        };
        void loadPhoto();
        const id = setInterval(() => void loadPhoto(), 120_000);
        return () => clearInterval(id);
    }, [settings.photoBackground, idle]);

    // Revoke any remaining object URLs on unmount
    useEffect(() => () => { photosRef.current.forEach((p) => URL.revokeObjectURL(p.url)); }, []);

    // City search — debounced geocoding lookup (Open-Meteo, no API key)
    useEffect(() => {
        if (!settingsOpen) return;
        const q = citySearch.trim();
        if (q.length < 2) { setCityResults([]); return; }
        const lang = (i18n.language || 'en').slice(0, 2);
        const id = setTimeout(() => {
            setSearchingCity(true);
            fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=${lang}&format=json`)
                .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
                .then((d: { results?: GeoResult[] }) => setCityResults(d.results || []))
                .catch(() => setCityResults([]))
                .finally(() => setSearchingCity(false));
        }, 350);
        return () => clearTimeout(id);
    }, [citySearch, settingsOpen, i18n.language]);

    // ── Touch interactions (optimistic, with a ~5s undo affordance) ──

    const completeTask = (task: Task) => {
        setTasks((prev) => prev.map((x) => (x.id === task.id ? { ...x, is_completed: true } : x)));
        setDoneTasks((prev) => [...prev.filter((d) => d.id !== task.id), { id: task.id, title: task.title }]);
        window.setTimeout(() => setDoneTasks((prev) => prev.filter((d) => d.id !== task.id)), 5_000);
        api.put(`/api/tasks/${task.id}`, { is_completed: true }).catch(() => void loadAll());
    };

    const undoTask = (id: string) => {
        setDoneTasks((prev) => prev.filter((d) => d.id !== id));
        setTasks((prev) => prev.map((x) => (x.id === id ? { ...x, is_completed: false } : x)));
        api.put(`/api/tasks/${id}`, { is_completed: false }).catch(() => void loadAll());
    };

    const checkShoppingItem = (item: ShoppingItem) => {
        setShopping((prev) => prev.map((x) => (x.id === item.id ? { ...x, is_checked: true } : x)));
        setDoneShopping((prev) => [...prev.filter((d) => d.id !== item.id), { id: item.id, name: item.name }]);
        window.setTimeout(() => setDoneShopping((prev) => prev.filter((d) => d.id !== item.id)), 5_000);
        api.put(`/api/shopping/${item.id}`, { is_checked: true }).catch(() => void loadAll());
    };

    const undoShoppingItem = (id: string) => {
        setDoneShopping((prev) => prev.filter((d) => d.id !== id));
        setShopping((prev) => prev.map((x) => (x.id === id ? { ...x, is_checked: false } : x)));
        api.put(`/api/shopping/${id}`, { is_checked: false }).catch(() => void loadAll());
    };

    // Notes: a delete can't be re-posted, so the DELETE only fires AFTER the
    // 5s undo window — "undo" simply cancels the pending removal.
    const dismissNote = (note: FamilyNote) => {
        setDismissedNotes((prev) => [...prev.filter((d) => d.id !== note.id), { id: note.id, content: note.content }]);
        const timer = window.setTimeout(() => {
            noteTimers.current.delete(note.id);
            setDismissedNotes((prev) => prev.filter((d) => d.id !== note.id));
            setNotes((prev) => prev.filter((x) => x.id !== note.id)); // no flash while the DELETE lands
            api.delete(`/api/notes/${note.id}`).catch(() => void loadAll());
        }, 5_000);
        noteTimers.current.set(note.id, timer);
    };

    const undoNote = (id: string) => {
        const timer = noteTimers.current.get(id);
        if (timer !== undefined) {
            window.clearTimeout(timer);
            noteTimers.current.delete(id);
        }
        setDismissedNotes((prev) => prev.filter((d) => d.id !== id));
    };

    useEffect(() => {
        const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
        document.addEventListener('fullscreenchange', onChange);
        return () => document.removeEventListener('fullscreenchange', onChange);
    }, []);

    const toggleFullscreen = () => {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen().catch(() => {});
    };

    const todayAppointments = useMemo(
        () => [...appointments].sort((a, b) => a.start_time.localeCompare(b.start_time)),
        [appointments]
    );
    const pendingTasks = useMemo(() => tasks.filter((t) => !t.is_completed).slice(0, 8), [tasks]);
    const pendingShopping = useMemo(() => shopping.filter((s) => !s.is_checked).slice(0, 6), [shopping]);
    const todayMeals = useMemo(
        () => [...meals].sort((a, b) => MEAL_ORDER.indexOf(a.meal_type) - MEAL_ORDER.indexOf(b.meal_type)),
        [meals]
    );
    const todayPlanning = useMemo(() => {
        const day = isoDay(new Date());
        return planning
            .filter((p) => p.day_of_week === day)
            .sort((a, b) => a.start_time.localeCompare(b.start_time));
    }, [planning]);
    // Keep the fridge glanceable: hide pending-dismissed notes, cap at the 6 most recent
    const visibleNotes = useMemo(
        () => notes.filter((n) => !dismissedNotes.some((d) => d.id === n.id)).slice(0, 6),
        [notes, dismissedNotes]
    );

    const clock = formatTime(now);
    const dateLabel = new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(now);
    // Night quiet hours: checked with the clock (every 15 s).
    const quiet = isQuietTime(quietHours, now);
    // Cards switched off in Settings collapse; the others reflow.
    const sideCount = [cards.meals, cards.whereabouts, cards.tasks, cards.shopping].filter(Boolean).length;
    const showNotes = cards.notes && isModuleEnabled('notes') && (visibleNotes.length > 0 || dismissedNotes.length > 0);
    const showPinned = cards.pinnedNotes && hasPinnedNotes(pinnedNotes);
    const showRoutines = cards.routines && hasKioskRoutines(kioskRoutines.data);

    const mealLabel = (v: string) => t(`meals:mealTypes.${v}`, { defaultValue: v });

    const photoActive = settings.photoBackground && photos.length > 0;
    // Panels are tinted Liquid Glass cards, over the ambient canvas or over the
    // dimmed photo; they turn solid with ?transparency=reduced on the tablet.
    const panelClass = 'glass-card p-6';
    // Utility buttons sit inside one glass pill, so they are plain themselves
    // (never glass inside glass).
    const topButtonClass =
        'glass-dock-item flex h-11 w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-surface-2/60 hover:text-foreground active:bg-surface-2';

    return (
        // Transparent: the ambient canvas (design/liquid-glass.css) shows through.
        <div className="relative min-h-screen text-foreground">
            {/* Immich photo background (soft, dimmed, behind everything) */}
            {photoActive && (
                <div className="fixed inset-0 z-0" aria-hidden="true">
                    {photos.map((p) => <PhotoLayer key={p.id} url={p.url} />)}
                    <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-black/40 to-black/60" />
                </div>
            )}

            <div className="relative z-10">
            {/* Top bar */}
            <header className="flex flex-wrap items-end justify-between gap-4 px-6 pt-6 lg:px-12 lg:pt-10">
                <div>
                    <div className={cn(
                        'text-glow-hearth font-serif text-[clamp(3rem,9vw,7rem)] font-semibold leading-none tabular-nums',
                        photoActive && 'text-white drop-shadow-md'
                    )}>
                        {clock}
                    </div>
                    <p className={cn(
                        'mt-2 text-[clamp(1rem,2.2vw,1.6rem)] capitalize',
                        photoActive ? 'text-white/85' : 'text-muted-foreground'
                    )}>{dateLabel}</p>
                </div>

                {/* Weather — only when a location is configured and the API answered */}
                {weather && settings.location && (
                    <div className={cn(panelClass, 'hidden items-center gap-4 px-5 py-3 sm:flex')}>
                        {weatherIcon(weather.code, weather.isDay, 'icon-glow h-10 w-10 shrink-0 text-hearth')}
                        <div>
                            <div className="font-serif text-[clamp(1.6rem,3vw,2.4rem)] font-semibold leading-none tabular-nums">
                                {toTemperature(weather.temp, units)}°
                            </div>
                            <p className="mt-1 whitespace-nowrap text-caption text-muted-foreground">
                                {settings.location.name} · ↑ {toTemperature(weather.max, units)}° ↓ {toTemperature(weather.min, units)}°
                            </p>
                        </div>
                        {weather.hours.length > 0 && (
                            <div className="hidden items-center gap-4 border-l border-border pl-4 xl:flex">
                                {weather.hours.map((h) => (
                                    <div key={h.time} className="flex flex-col items-center gap-1">
                                        <span className="whitespace-nowrap text-micro text-muted-foreground">
                                            {formatHour(new Date(h.time))}
                                        </span>
                                        {weatherIcon(h.code, true, 'h-4 w-4 text-muted-foreground')}
                                        <span className="text-caption tabular-nums">{toTemperature(h.temp, units)}°</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                <div className="flex items-center gap-4">
                    {/* The Circe mark in a glowing badge of its own, apart from the controls. */}
                    <div className="glass-badge hidden items-center gap-2.5 py-1.5 pl-1.5 pr-5 sm:flex">
                        <img
                            src={`${import.meta.env.BASE_URL}circe-icon.png`}
                            alt=""
                            className="h-10 w-10 object-contain"
                        />
                        <span className="font-serif text-h2 font-semibold tracking-tight text-foreground">Circe</span>
                    </div>
                    {/* Utility controls: one floating glass pill. */}
                    <div className="glass-dock flex items-center gap-1">
                        <button
                            type="button"
                            onClick={() => setSettingsOpen(true)}
                            aria-label={t('kiosk:displaySettings.open')}
                            className={topButtonClass}
                        >
                            <SettingsIcon className="h-5 w-5" />
                        </button>
                        <button
                            type="button"
                            onClick={toggleFullscreen}
                            aria-label={isFullscreen ? t('kiosk:exitFullscreen') : t('kiosk:fullscreen')}
                            className={topButtonClass}
                        >
                            {isFullscreen ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
                        </button>
                        <Link
                            to="/"
                            aria-label={t('kiosk:exit')}
                            className={topButtonClass}
                        >
                            <X className="h-5 w-5" />
                        </Link>
                    </div>
                </div>
            </header>

            <main className="grid grid-cols-1 gap-5 px-6 pb-28 pt-6 lg:grid-cols-3 lg:gap-6 lg:px-12">
                {/* Circe Morning Briefing: the day at a glance until dismissed for today; hidden in the night quiet hours. */}
                {cards.briefing && <KioskMorningBriefing className="lg:col-span-3" quiet={quiet} />}

                {/* Circe Spells: a hearth-gold banner while a spell is cast; hidden in the night quiet hours. */}
                {cards.spells && <SpellBanner className="lg:col-span-3" quiet={quiet} />}

                {/* Circe: Smart Restock, a slim strip only while something is due. */}
                {isModuleEnabled('pantry') && cards.restock && <RestockDueStrip className="lg:col-span-3" />}

                {/* Circe Smart Home: the pinned devices, live from Home Assistant. */}
                {cards.smartHome && <KioskQuickControls className={cn(panelClass, 'lg:col-span-3')} quiet={quiet} />}

                {/* Circe Daily Routines & Bins: pinned check-in tiles and next bin night. */}
                {showRoutines && <KioskRoutinesCard state={kioskRoutines} quiet={quiet} className="lg:col-span-3" />}

                {/* Circe Pinned Notes: Shared Notes pinned to the wall, signed D / M; folds away when none is pinned. */}
                {showPinned && <KioskPinnedNotes state={pinnedNotes} quiet={quiet} className="lg:col-span-3" />}

                {/* Every card switched off in Settings: say where they went. */}
                {!cards.schedule && !cards.smartHome && !cards.briefing && sideCount === 0 && !showNotes && !showPinned && !showRoutines && (
                    <section className={cn(panelClass, 'lg:col-span-3')}>
                        <p className="py-10 text-center text-h2 text-muted-foreground">{t('household:kiosk.allHidden')}</p>
                    </section>
                )}

                {/* Schedule — wide column, the whole width when it stands alone */}
                {cards.schedule && (
                <section className={cn(panelClass, sideCount > 0 ? 'lg:col-span-2' : 'lg:col-span-3', 'lg:p-8')}>
                    <h2 className="mb-5 flex items-center gap-3 font-serif text-h1">
                        <Emblem name="sundial" className="icon-glow h-8 w-8" /> {t('kiosk:schedule')}
                    </h2>
                    {todayAppointments.length === 0 ? (
                        <p className="py-10 text-center text-h2 text-muted-foreground">{t('kiosk:empty.appointments')}</p>
                    ) : (
                        <div className="divide-y divide-border">
                            {todayAppointments.map((a) => (
                                <div key={a.occurrence_id || a.id} className="grid grid-cols-[9.5rem_1fr] items-baseline gap-4 py-4">
                                    <div className="whitespace-nowrap font-serif text-[clamp(1.4rem,2.4vw,2rem)] tabular-nums text-muted-foreground">
                                        {hhmm(a.start_time)}
                                    </div>
                                    <div className="min-w-0">
                                        <p className="truncate text-[clamp(1.2rem,2.2vw,1.9rem)] font-semibold">{a.title}</p>
                                        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-body text-muted-foreground">
                                            {a.location && (
                                                <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{a.location}</span>
                                            )}
                                            {(a.family_members_data || []).map((m) => (
                                                <span key={m.id} className="inline-flex items-center gap-1.5">
                                                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: m.color }} />
                                                    {m.name}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </section>
                )}

                {/* Right column beside the schedule; without it, the cards
                    share the full width in a grid, with no gaps left behind. */}
                {sideCount > 0 && (
                <div className={cards.schedule
                    ? 'flex flex-col gap-5 lg:gap-6'
                    : cn('grid grid-cols-1 items-start gap-5 lg:col-span-3 lg:gap-6', sideCount > 1 && 'sm:grid-cols-2', SIDE_COLUMNS[sideCount])}
                >
                    {/* Meals */}
                    {cards.meals && (
                    <section className={panelClass}>
                        <h2 className="mb-4 flex items-center gap-2.5 font-serif text-h2">
                            <Emblem name={SECTION_EMBLEMS['/meal-planning']} className="icon-glow h-7 w-7" /> {t('kiosk:meals')}
                        </h2>
                        {todayMeals.length === 0 ? (
                            <p className="py-4 text-center text-body text-muted-foreground">{t('kiosk:empty.meals')}</p>
                        ) : (
                            <ul className="space-y-2.5">
                                {todayMeals.map((m) => (
                                    <li key={m.id} className="flex items-baseline justify-between gap-3">
                                        <span className="text-caption uppercase tracking-wide text-muted-foreground">{mealLabel(m.meal_type)}</span>
                                        <span className="min-w-0 flex-1 truncate text-right text-body font-medium">{m.recipe?.name || m.custom_meal}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                    )}

                    {/* Who's where */}
                    {cards.whereabouts && (
                    <section className={panelClass}>
                        <h2 className="mb-4 flex items-center gap-2.5 font-serif text-h2">
                            <Emblem name="compass" className="icon-glow h-7 w-7" /> {t('kiosk:whereabouts')}
                        </h2>
                        {todayPlanning.length === 0 ? (
                            <p className="py-4 text-center text-body text-muted-foreground">{t('kiosk:empty.whereabouts')}</p>
                        ) : (
                            <ul className="space-y-2.5">
                                {todayPlanning.map((p) => (
                                    <li key={p.id} className="flex items-center gap-3">
                                        <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: p.family_member_color }} />
                                        <span className="font-medium">{p.family_member_name}</span>
                                        <span className="min-w-0 flex-1 truncate text-muted-foreground">{p.title}</span>
                                        <span className="shrink-0 tabular-nums text-muted-foreground">{formatTime(p.start_time)}–{formatTime(p.end_time)}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                    )}

                    {/* Tasks — tap to complete (large hit areas, no hover needed) */}
                    {cards.tasks && (
                    <section className={panelClass}>
                        <h2 className="mb-3 flex items-center gap-2.5 font-serif text-h2">
                            <Emblem name={SECTION_EMBLEMS['/tasks']} className="icon-glow h-7 w-7" /> {t('kiosk:tasks')}
                        </h2>
                        {pendingTasks.length === 0 && doneTasks.length === 0 ? (
                            <p className="py-4 text-center text-body text-muted-foreground">{t('kiosk:empty.tasks')}</p>
                        ) : (
                            <ul className="space-y-1">
                                {doneTasks.map((d) => (
                                    <li key={`done-${d.id}`} className="flex items-center gap-3 rounded-input bg-success/10 px-3 py-2.5 text-success">
                                        <Check className="h-5 w-5 shrink-0" />
                                        <span className="min-w-0 flex-1 truncate line-through">{d.title}</span>
                                        <button
                                            type="button"
                                            onClick={() => undoTask(d.id)}
                                            className="flex shrink-0 items-center gap-1.5 rounded-input px-2.5 py-1.5 text-caption font-medium underline-offset-2 active:underline"
                                        >
                                            <Undo2 className="h-4 w-4" /> {t('kiosk:undo')}
                                        </button>
                                    </li>
                                ))}
                                {pendingTasks.map((task) => (
                                    <li key={task.id}>
                                        <button
                                            type="button"
                                            onClick={() => completeTask(task)}
                                            className="flex w-full items-center gap-3 rounded-input px-3 py-2.5 text-left transition-colors active:bg-surface-2"
                                        >
                                            <span className="h-5 w-5 shrink-0 rounded-full border-2 border-muted-foreground/50" />
                                            <span className="min-w-0 flex-1 truncate">{task.title}</span>
                                            {(task.points ?? 0) > 0 && (
                                                <span className="shrink-0 text-caption text-hearth">⭐ {task.points}</span>
                                            )}
                                            {(task.assigned_to_members || []).length > 0 && (
                                                // Everyone the task is assigned to, not only the first.
                                                <span className="max-w-[45%] shrink-0 truncate text-caption text-muted-foreground">
                                                    {(task.assigned_to_members || []).map((m) => m.name).join(', ')}
                                                </span>
                                            )}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                    )}

                    {/* Shopping — top unchecked items, tap to check off */}
                    {cards.shopping && (
                    <section className={panelClass}>
                        <h2 className="mb-3 flex items-center gap-2.5 font-serif text-h2">
                            <Emblem name={SECTION_EMBLEMS['/shopping']} className="icon-glow h-7 w-7" /> {t('kiosk:shopping')}
                        </h2>
                        {pendingShopping.length === 0 && doneShopping.length === 0 ? (
                            <p className="py-4 text-center text-body text-muted-foreground">{t('kiosk:empty.shopping')}</p>
                        ) : (
                            <ul className="space-y-1">
                                {doneShopping.map((d) => (
                                    <li key={`done-${d.id}`} className="flex items-center gap-3 rounded-input bg-success/10 px-3 py-2.5 text-success">
                                        <Check className="h-5 w-5 shrink-0" />
                                        <span className="min-w-0 flex-1 truncate line-through">{d.name}</span>
                                        <button
                                            type="button"
                                            onClick={() => undoShoppingItem(d.id)}
                                            className="flex shrink-0 items-center gap-1.5 rounded-input px-2.5 py-1.5 text-caption font-medium underline-offset-2 active:underline"
                                        >
                                            <Undo2 className="h-4 w-4" /> {t('kiosk:undo')}
                                        </button>
                                    </li>
                                ))}
                                {pendingShopping.map((item) => (
                                    <li key={item.id}>
                                        <button
                                            type="button"
                                            onClick={() => checkShoppingItem(item)}
                                            className="flex w-full items-center gap-3 rounded-input px-3 py-2.5 text-left transition-colors active:bg-surface-2"
                                        >
                                            <span className="h-5 w-5 shrink-0 rounded-[6px] border-2 border-muted-foreground/50" />
                                            <span className="min-w-0 flex-1 truncate">{item.name}</span>
                                            {item.quantity ? (
                                                <span className="shrink-0 text-caption text-muted-foreground">
                                                    {formatKitchenQuantity(item.quantity, item.unit, units)}
                                                </span>
                                            ) : null}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                    )}
                </div>
                )}

                {/* Family notes — post-its, shown only when there's something on the fridge */}
                {showNotes && (
                    <section className={cn(panelClass, 'lg:col-span-3')}>
                        <h2 className="mb-5 flex items-center gap-3 font-serif text-h1">
                            <Emblem name={SECTION_EMBLEMS['/posts']} className="icon-glow h-8 w-8" /> {t('notes:title')}
                        </h2>
                        {dismissedNotes.map((d) => (
                            <div key={`done-${d.id}`} className="mb-3 flex items-center gap-3 rounded-input bg-success/10 px-3 py-2.5 text-success">
                                <Check className="h-5 w-5 shrink-0" />
                                <span className="min-w-0 flex-1 truncate line-through">{d.content}</span>
                                <button
                                    type="button"
                                    onClick={() => undoNote(d.id)}
                                    className="flex shrink-0 items-center gap-1.5 rounded-input px-2.5 py-1.5 text-caption font-medium underline-offset-2 active:underline"
                                >
                                    <Undo2 className="h-4 w-4" /> {t('kiosk:undo')}
                                </button>
                            </div>
                        ))}
                        <FamilyNotes notes={visibleNotes} variant="kiosk" onDismiss={dismissNote} />
                    </section>
                )}
            </main>
            </div>

            {/* Cast a Spell, under the night dimming (z 62) and the screensaver. */}
            <CastSpellButton className="fixed bottom-[calc(1.25rem+env(safe-area-inset-bottom))] right-[calc(1.25rem+env(safe-area-inset-right))] z-40" />

            {/* Settings overlay (per-device) */}            {settingsOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
                    {/* Plain scrim: the sheet is the glass layer, never glass on glass. */}
                    <div className="absolute inset-0 bg-black/40" onClick={() => setSettingsOpen(false)} />
                    <div className="glass-sheet relative max-h-full w-full max-w-md overflow-y-auto rounded-card p-6">
                        <div className="mb-5 flex items-center justify-between gap-3">
                            <h2 className="font-serif text-h2">{t('kiosk:displaySettings.title')}</h2>
                            <button
                                type="button"
                                onClick={() => setSettingsOpen(false)}
                                aria-label={t('kiosk:displaySettings.close')}
                                className="rounded-input p-2 text-muted-foreground active:bg-surface-2"
                            >
                                <X className="h-5 w-5" />
                            </button>
                        </div>

                        {/* Weather location */}
                        <div className="space-y-2">
                            <p className="text-caption font-medium">{t('kiosk:displaySettings.location')}</p>
                            {settings.location ? (
                                <div className="flex items-center justify-between gap-3 rounded-input border border-border bg-surface-2 px-3 py-2.5">
                                    <span className="inline-flex min-w-0 items-center gap-2">
                                        <MapPin className="h-4 w-4 shrink-0 text-primary" />
                                        <span className="truncate font-medium">{settings.location.name}</span>
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => setSettings((s) => ({ ...s, location: null }))}
                                        className="shrink-0 rounded-input px-2 py-1 text-caption text-muted-foreground underline-offset-2 active:underline"
                                    >
                                        {t('kiosk:displaySettings.change')}
                                    </button>
                                </div>
                            ) : (
                                <>
                                    <div className="relative">
                                        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                                        <input
                                            value={citySearch}
                                            onChange={(e) => setCitySearch(e.target.value)}
                                            placeholder={t('kiosk:displaySettings.searchPlaceholder')}
                                            className="w-full rounded-input border border-border bg-background py-2.5 pl-9 pr-3 text-body outline-none focus:border-border-strong"
                                        />
                                    </div>
                                    {citySearch.trim().length >= 2 && !searchingCity && (
                                        cityResults.length === 0 ? (
                                            <p className="px-1 text-caption text-muted-foreground">{t('kiosk:displaySettings.noResults')}</p>
                                        ) : (
                                            <div className="divide-y divide-border overflow-hidden rounded-input border border-border">
                                                {cityResults.map((r) => (
                                                    <button
                                                        key={r.id}
                                                        type="button"
                                                        onClick={() => {
                                                            setSettings((s) => ({ ...s, location: { name: r.name, lat: r.latitude, lon: r.longitude } }));
                                                            setCitySearch('');
                                                            setCityResults([]);
                                                        }}
                                                        className="flex w-full items-baseline gap-2 px-3 py-2.5 text-left active:bg-surface-2"
                                                    >
                                                        <span className="font-medium">{r.name}</span>
                                                        <span className="min-w-0 flex-1 truncate text-caption text-muted-foreground">
                                                            {[r.admin1, r.country].filter(Boolean).join(', ')}
                                                        </span>
                                                    </button>
                                                ))}
                                            </div>
                                        )
                                    )}
                                    <p className="text-caption text-muted-foreground">{t('kiosk:displaySettings.noLocation')}</p>
                                </>
                            )}
                        </div>

                        {/* Units, cards and quiet hours are the household's, in Settings. */}
                        <p className="mt-6 rounded-input border border-border bg-surface-2/40 px-3 py-2.5 text-micro text-muted-foreground">
                            {t('household:kiosk.sheetHint')}
                        </p>

                        {/* Photo background toggle */}
                        <div className="mt-6 flex items-start justify-between gap-4">
                            <div>
                                <p className="text-caption font-medium">{t('kiosk:displaySettings.photoBackground')}</p>
                                <p className="mt-0.5 text-micro text-muted-foreground">{t('kiosk:displaySettings.photoBackgroundHint')}</p>
                            </div>
                            <button
                                type="button"
                                role="switch"
                                aria-checked={settings.photoBackground}
                                aria-label={t('kiosk:displaySettings.photoBackground')}
                                onClick={() => setSettings((s) => ({ ...s, photoBackground: !s.photoBackground }))}
                                className={cn(
                                    "relative h-7 w-12 shrink-0 rounded-full transition-colors focus-circe-gold before:absolute before:-inset-x-1 before:-inset-y-2 before:content-['']",
                                    settings.photoBackground ? 'bg-primary' : 'border border-border bg-surface-2'
                                )}
                            >
                                <span className={cn(
                                    'absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all',
                                    settings.photoBackground ? 'left-6' : 'left-1'
                                )} />
                            </button>
                        </div>

                        {/* Screensaver: when it starts, and what it shows */}
                        <div className="mt-6">
                            <p className="text-caption font-medium">{t('kiosk:displaySettings.screensaver')}</p>
                            <p className="mt-0.5 text-micro text-muted-foreground">{t('kiosk:displaySettings.screensaverHint')}</p>
                            <div
                                role="group"
                                aria-label={t('kiosk:displaySettings.screensaver')}
                                className="mt-3 flex flex-wrap items-center gap-1 rounded-input border border-border p-0.5"
                            >
                                {SCREENSAVER_DELAYS.map((minutes) => (
                                    <button
                                        key={minutes}
                                        type="button"
                                        aria-pressed={settings.screensaverMinutes === minutes}
                                        onClick={() => setSettings((s) => ({ ...s, screensaverMinutes: minutes }))}
                                        className={cn(
                                            'flex-1 whitespace-nowrap rounded px-2 py-2 text-body transition-colors',
                                            settings.screensaverMinutes === minutes
                                                ? 'bg-primary-soft font-medium text-primary'
                                                : 'text-muted-foreground active:bg-surface-2'
                                        )}
                                    >
                                        {minutes === 0
                                            ? t('kiosk:displaySettings.screensaverOff')
                                            : t('kiosk:displaySettings.screensaverMinutes', { minutes })}
                                    </button>
                                ))}
                            </div>
                            {settings.screensaverMinutes > 0 && (
                                <>
                                    <div
                                        role="group"
                                        aria-label={t('kiosk:displaySettings.screensaverStyle')}
                                        className="mt-2 flex items-center gap-1 rounded-input border border-border p-0.5"
                                    >
                                        {(['photos', 'clock'] as const).map((style) => (
                                            <button
                                                key={style}
                                                type="button"
                                                aria-pressed={settings.screensaverStyle === style}
                                                onClick={() => setSettings((s) => ({ ...s, screensaverStyle: style }))}
                                                className={cn(
                                                    'flex-1 rounded px-3 py-2 text-body transition-colors',
                                                    settings.screensaverStyle === style
                                                        ? 'bg-primary-soft font-medium text-primary'
                                                        : 'text-muted-foreground active:bg-surface-2'
                                                )}
                                            >
                                                {style === 'photos'
                                                    ? t('kiosk:displaySettings.screensaverPhotos')
                                                    : t('kiosk:displaySettings.screensaverClock')}
                                            </button>
                                        ))}
                                    </div>
                                    <p className="mt-2 text-micro text-muted-foreground">{t('kiosk:displaySettings.screensaverStyleHint')}</p>
                                </>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {idle && <KioskScreensaver style={settings.screensaverStyle} onWake={() => setIdle(false)} />}

            {/* Night quiet hours: the whole display, screensaver included, sinks
                into the dark; lifted while the display settings or Cast a Spell are open. */}
            {quietHours.enabled && (
                <div
                    className="kiosk-quiet-dim"
                    data-active={quiet && !settingsOpen && !castSpellOpen ? 'true' : 'false'}
                    style={{ '--kiosk-dim': String(quietHours.dimLevel) } as React.CSSProperties}
                    aria-hidden="true"
                />
            )}

            {/* Overhead flyover: aircraft outlines gliding over the Kiosk (tap one
                for its card), a hearth-gold veil in the alert zone, and the clear
                glass flight card (Settings: size, timing, quiet hours). */}
            <FlightOverlay
                snapshot={flights.snapshot}
                receivedAt={flights.receivedAt}
                quiet={{ active: quiet, pauseFlyover: quietHours.pauseFlyover, dimLevel: quietHours.dimLevel }}
            />
        </div>
    );
};

export default Kiosk;
