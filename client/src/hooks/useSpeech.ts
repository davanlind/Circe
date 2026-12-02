import { useCallback, useEffect, useRef, useState } from 'react';
import i18n from '../i18n';
import { speechPieces } from '../lib/castSpell';

/**
 * Speaking to Circe and hearing it answer, with what the browser has built in
 * (Web Speech API). Nothing is recorded or sent by Circe itself: the browser
 * turns speech into text, with its maker's service on most devices.
 */

// TypeScript's DOM types have no SpeechRecognition.
interface RecognitionResultEvent extends Event {
    readonly results: ArrayLike<ArrayLike<{ readonly transcript: string }> & { readonly isFinal: boolean }>;
}

interface RecognitionErrorEvent extends Event {
    readonly error: string;
}

interface Recognition {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    maxAlternatives: number;
    onresult: ((event: RecognitionResultEvent) => void) | null;
    onerror: ((event: RecognitionErrorEvent) => void) | null;
    onend: (() => void) | null;
    start(): void;
    stop(): void;
    abort(): void;
}

type RecognitionConstructor = new () => Recognition;

const recognitionConstructor = (): RecognitionConstructor | null => {
    if (typeof window === 'undefined') return null;
    const scope = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
    return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
};

/** The household speaks Australian English. */
export const SPEECH_LANGUAGE = 'en-AU';

/** A browser that never says it has finished must not keep the microphone open. */
const LISTEN_LIMIT_MS = 45_000;

export type SpeechInputError = 'not-allowed' | 'no-speech' | 'no-microphone' | 'network' | 'unavailable';

const errorOf = (code: string): SpeechInputError | null => {
    switch (code) {
        case 'aborted': return null;
        case 'not-allowed': return 'not-allowed';
        case 'no-speech': return 'no-speech';
        case 'audio-capture': return 'no-microphone';
        case 'network': return 'network';
        default: return 'unavailable';
    }
};

export interface SpeechInput {
    /** The browser can listen (and the page is served over HTTPS). */
    supported: boolean;
    listening: boolean;
    /** What has been heard so far. */
    heard: string;
    error: SpeechInputError | null;
    start: () => void;
    /** Stops listening and hands over what was heard. */
    stop: () => void;
    /** Stops listening and forgets it. */
    cancel: () => void;
    clearError: () => void;
}

/**
 * One spoken sentence at a time. `continuous` stays false: iOS Safari only
 * hands over a clean, finished transcript that way. Interim results feed the
 * live text, and the last thing heard counts even when the browser (iOS again)
 * never marks it as final.
 */
export const useSpeechInput = (onHeard: (text: string) => void): SpeechInput => {
    const [supported] = useState(() => recognitionConstructor() !== null && window.isSecureContext !== false);
    const [listening, setListening] = useState(false);
    const [heard, setHeard] = useState('');
    const [error, setError] = useState<SpeechInputError | null>(null);
    const current = useRef<Recognition | null>(null);
    const deliver = useRef(onHeard);
    deliver.current = onHeard;

    const start = useCallback(() => {
        const Constructor = recognitionConstructor();
        if (!Constructor || current.current) return;

        const recognition = new Constructor();
        recognition.lang = SPEECH_LANGUAGE;
        recognition.continuous = false;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        let transcript = '';
        const limit = window.setTimeout(() => recognition.stop(), LISTEN_LIMIT_MS);
        const isCurrent = () => current.current === recognition;

        recognition.onresult = (event) => {
            if (!isCurrent()) return;
            // The whole sentence each time, rather than adding pieces up: Android
            // repeats earlier words in its later results.
            const pieces: string[] = [];
            for (let i = 0; i < event.results.length; i += 1) {
                const piece = event.results[i][0]?.transcript.trim() ?? '';
                const last = pieces[pieces.length - 1];
                if (last !== undefined && piece.toLowerCase().startsWith(last.toLowerCase())) pieces[pieces.length - 1] = piece;
                else if (piece) pieces.push(piece);
            }
            transcript = pieces.join(' ');
            setHeard(transcript);
        };
        recognition.onerror = (event) => {
            if (isCurrent()) setError(errorOf(event.error));
        };
        // Always the last event, after a result, an error or stop().
        recognition.onend = () => {
            window.clearTimeout(limit);
            if (!isCurrent()) return;
            current.current = null;
            setListening(false);
            setHeard('');
            const text = transcript.trim();
            if (text) {
                setError(null);
                deliver.current(text);
            }
        };

        current.current = recognition;
        setError(null);
        setHeard('');
        try {
            recognition.start();
            setListening(true);
        } catch {
            window.clearTimeout(limit);
            current.current = null;
            setError('unavailable');
        }
    }, []);

    const stop = useCallback(() => current.current?.stop(), []);

    const cancel = useCallback(() => {
        const recognition = current.current;
        if (!recognition) return;
        // No longer the current one, so its last events are ignored.
        current.current = null;
        setListening(false);
        setHeard('');
        recognition.abort();
    }, []);

    useEffect(() => cancel, [cancel]);

    // A locked phone or another tab: nobody is talking to Circe any more.
    useEffect(() => {
        if (!listening) return;
        const onVisibility = () => { if (document.hidden) cancel(); };
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, [listening, cancel]);

    const clearError = useCallback(() => setError(null), []);

    return { supported, listening, heard, error, start, stop, cancel, clearError };
};

// ── Reading replies aloud ────────────────────────────────────────────────────

const synthesis = (): SpeechSynthesis | null =>
    (typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window ? window.speechSynthesis : null);

export const canSpeak = (): boolean => synthesis() !== null;

/** Australian English for English, else the app's language. */
const replyLanguage = (): string => {
    const language = (i18n.resolvedLanguage || i18n.language || 'en').split('-')[0];
    return language === 'en' ? SPEECH_LANGUAGE : language;
};

const voiceFor = (language: string): SpeechSynthesisVoice | null => {
    const voices = synthesis()?.getVoices() ?? [];
    const tag = (voice: SpeechSynthesisVoice) => voice.lang.replace('_', '-').toLowerCase();
    return voices.find((voice) => tag(voice) === language.toLowerCase())
        ?? voices.find((voice) => tag(voice).startsWith(language.slice(0, 2).toLowerCase()))
        ?? null;
};

export const stopSpeaking = (): void => {
    synthesis()?.cancel();
};

/** Reads a reply aloud, in place of whatever is being read. */
export const speak = (text: string): void => {
    const speech = synthesis();
    if (!speech) return;
    speech.cancel();
    const language = replyLanguage();
    const voice = voiceFor(language);
    for (const piece of speechPieces(text)) {
        const utterance = new SpeechSynthesisUtterance(piece);
        utterance.lang = voice?.lang ?? language;
        if (voice) utterance.voice = voice;
        speech.speak(utterance);
    }
};

/**
 * iPhones only speak once a tap has made them speak. Called from the taps that
 * start a question, so that the answer, seconds later, is allowed to be heard.
 */
export const unlockSpeech = (): void => {
    const speech = synthesis();
    if (!speech || speech.speaking) return;
    const silence = new SpeechSynthesisUtterance(' ');
    silence.volume = 0;
    speech.speak(silence);
};
