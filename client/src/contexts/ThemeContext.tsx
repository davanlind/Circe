import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';

type Theme = 'light' | 'dark' | 'system';

/**
 * Where the sections of the app are listed on a wide screen: a bar with the
 * sections of every day, set at the bottom, on the left or on the right, with
 * everything else behind "More"; or a menu of every section down the side.
 * On a phone the bar is always at the bottom.
 */
export type NavStyle = 'dock' | 'dock-left' | 'dock-right' | 'sidebar';
export const NAV_STYLES: readonly NavStyle[] = ['dock', 'dock-left', 'dock-right', 'sidebar'];

/**
 * The colour of buttons, links and what is selected. Hearth is the Circe
 * icon's: glowing gold in the dark theme, deep indigo in the light one.
 */
export type Accent = 'hearth' | 'blue' | 'green' | 'violet' | 'orange' | 'slate';
export const ACCENTS: readonly Accent[] = ['hearth', 'blue', 'green', 'violet', 'orange', 'slate'];
export const DEFAULT_ACCENT: Accent = 'hearth';

const THEMES: readonly Theme[] = ['light', 'dark', 'system'];
/** Circe is dark until someone on this device picks otherwise. */
export const DEFAULT_THEME: Theme = 'dark';
// The old OpenFamily key held 'system' on every device (it was written on each
// load), so only an explicit light or dark choice is carried over from it.
const THEME_KEY = 'circe_theme';
const LEGACY_THEME_KEY = 'theme';

const storedTheme = (): Theme => {
    try {
        const value = localStorage.getItem(THEME_KEY);
        if ((THEMES as readonly string[]).includes(value ?? '')) return value as Theme;
        const legacy = localStorage.getItem(LEGACY_THEME_KEY);
        if (legacy === 'light' || legacy === 'dark') return legacy;
    } catch {
        // Storage blocked: fall through to the default.
    }
    return DEFAULT_THEME;
};

const resolveTheme = (theme: Theme): 'light' | 'dark' => {
    if (theme !== 'system') return theme;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};

export type Corners = 'round' | 'square';
export type TextSize = 'normal' | 'large';

// All of these are kept on the device, like the theme: a tablet on the wall
// and a laptop need not agree, and nothing here is worth a request to the server.
const KEYS = {
    navStyle: 'of_nav_style',
    accent: 'of_accent',
    corners: 'of_corners',
    textSize: 'of_text_size',
} as const;

const stored = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
    try {
        const value = localStorage.getItem(key);
        return (allowed as readonly string[]).includes(value ?? '') ? (value as T) : fallback;
    } catch {
        return fallback;
    }
};

const keep = (key: string, value: string) => {
    try {
        localStorage.setItem(key, value);
    } catch {
        // Storage refused (private window): the choice lasts for this visit.
    }
};

interface ThemeContextType {
    theme: Theme;
    setTheme: (theme: Theme) => void;
    actualTheme: 'light' | 'dark';
    navStyle: NavStyle;
    setNavStyle: (style: NavStyle) => void;
    accent: Accent;
    setAccent: (accent: Accent) => void;
    corners: Corners;
    setCorners: (corners: Corners) => void;
    textSize: TextSize;
    setTextSize: (size: TextSize) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export const ThemeProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [theme, setThemeState] = useState<Theme>(storedTheme);

    const [actualTheme, setActualTheme] = useState<'light' | 'dark'>(() => resolveTheme(theme));
    const [navStyle, setNavStyleState] = useState<NavStyle>(() => stored(KEYS.navStyle, NAV_STYLES, 'dock'));
    // An accent saved before the Circe theme ('coral') is no longer offered: it
    // falls back to hearth.
    const [accent, setAccentState] = useState<Accent>(() => stored(KEYS.accent, ACCENTS, DEFAULT_ACCENT));
    const [corners, setCornersState] = useState<Corners>(() => stored(KEYS.corners, ['round', 'square'] as const, 'round'));
    const [textSize, setTextSizeState] = useState<TextSize>(() => stored(KEYS.textSize, ['normal', 'large'] as const, 'normal'));

    // Only a choice someone made is kept, so a later change of default reaches
    // every device that never picked.
    const setTheme = (value: Theme) => { setThemeState(value); keep(THEME_KEY, value); };
    const setNavStyle = (style: NavStyle) => { setNavStyleState(style); keep(KEYS.navStyle, style); };
    const setAccent = (value: Accent) => { setAccentState(value); keep(KEYS.accent, value); };
    const setCorners = (value: Corners) => { setCornersState(value); keep(KEYS.corners, value); };
    const setTextSize = (value: TextSize) => { setTextSizeState(value); keep(KEYS.textSize, value); };

    useEffect(() => {
        const root = window.document.documentElement;
        const apply = () => {
            const effectiveTheme = resolveTheme(theme);
            root.classList.remove('light', 'dark');
            root.classList.add(effectiveTheme);
            setActualTheme(effectiveTheme);
            // The browser bar follows the canvas (index.html sets it before first paint).
            document
                .querySelector('meta[name="theme-color"]')
                ?.setAttribute('content', effectiveTheme === 'dark' ? '#0B122E' : '#F3F5FC');
        };
        apply();
        if (theme !== 'system') return;
        // "System" follows the device when it switches between day and night.
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        media.addEventListener('change', apply);
        return () => media.removeEventListener('change', apply);
    }, [theme]);

    // The stylesheet reads these (design/tokens.css): the defaults carry no
    // attribute, so a page that never touched the settings is styled as before.
    useEffect(() => {
        const root = window.document.documentElement;
        const set = (name: string, value: string, fallback: string) => {
            if (value === fallback) root.removeAttribute(name);
            else root.setAttribute(name, value);
        };
        set('data-accent', accent, DEFAULT_ACCENT);
        set('data-corners', corners, 'round');
        set('data-text', textSize, 'normal');
    }, [accent, corners, textSize]);

    return (
        <ThemeContext.Provider
            value={{ theme, setTheme, actualTheme, navStyle, setNavStyle, accent, setAccent, corners, setCorners, textSize, setTextSize }}
        >
            {children}
        </ThemeContext.Provider>
    );
};

export const useTheme = () => {
    const context = useContext(ThemeContext);
    if (context === undefined) {
        throw new Error('useTheme must be used within a ThemeProvider');
    }
    return context;
};
