import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { WebSocketProvider } from './contexts/WebSocketContext';
import { HouseholdPreferencesProvider } from './contexts/HouseholdPreferencesContext';
import { AppToastProvider } from './components/ui';
import { EmblemDefs } from './components/ui/Emblem';
import App from './App';
import { isNative, initServerConfig } from './lib/serverConfig';
import { initDeepLinks } from './lib/deepLinks';
import './i18n';
// Circe typography, bundled with the app (never fetched from a font CDN):
// Cinzel, Roman inscriptional capitals, for headings, numbers and the brand;
// Alegreya Sans, a clean humanist sans with a calligraphic touch, for text.
import '@fontsource-variable/cinzel/wght.css';
import '@fontsource/alegreya-sans/400.css';
import '@fontsource/alegreya-sans/400-italic.css';
import '@fontsource/alegreya-sans/500.css';
import '@fontsource/alegreya-sans/700.css';
import '@fontsource/alegreya-sans/800.css';
import './index.css';

// Liquid Glass low-power fallback for old kiosk tablets (Galaxy Tab A SM-T510):
// open the app once with ?transparency=reduced (or =full to undo) and the
// device remembers it. Glass then renders as solid surfaces with no blur.
try {
    const requested = new URLSearchParams(window.location.search).get('transparency');
    if (requested === 'reduced' || requested === 'full') localStorage.setItem('circe_transparency', requested);
    if (localStorage.getItem('circe_transparency') === 'reduced') {
        document.documentElement.setAttribute('data-transparency', 'reduced');
    }
} catch {
    // Storage blocked: keep the default material.
}

// Demo (sub-path Pages) and the native app (no server-side routing) both use
// HashRouter; the real web app keeps clean BrowserRouter URLs.
const Router = import.meta.env.VITE_DEMO || isNative() ? HashRouter : BrowserRouter;

// Load the saved server URL (native only) before first render, then mount.
// Deep links are wired up in parallel: they only ever navigate, so they do not
// need to be ready before the first paint.
void initDeepLinks();
void initServerConfig().finally(() => {
    ReactDOM.createRoot(document.getElementById('root')!).render(
        <React.StrictMode>
            <Router>
                <ThemeProvider>
                    {/* Hearth-gold gradients for the section emblems, once for the whole app. */}
                    <EmblemDefs />
                    <AppToastProvider>
                        <AuthProvider>
                            <WebSocketProvider>
                                {/* Units, currency, Kiosk cards and quiet hours, family-wide. */}
                                <HouseholdPreferencesProvider>
                                    <App />
                                </HouseholdPreferencesProvider>
                            </WebSocketProvider>
                        </AuthProvider>
                    </AppToastProvider>
                </ThemeProvider>
            </Router>
        </React.StrictMode>
    );
});
