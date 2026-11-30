// Chart hues, in order: hearth gold (primary), moon blue, celestial violet,
// ember, green, grey. The names peach/plum are legacy token names.
export const CHART_COLOR_PRESETS = [
    'rgb(var(--primary))',
    'rgb(var(--peach))',
    'rgb(var(--plum))',
    'rgb(var(--warning))',
    'rgb(var(--success))',
    'rgb(var(--muted-foreground))',
];

// New people and new appointments start in Circe's celestial violet. Colours
// already saved (or picked from the presets) are family data and stay as they are.
export const DEFAULT_FAMILY_COLOR = '#8E7CE0';
export const DEFAULT_EVENT_COLOR = '#8E7CE0';

export const FAMILY_COLOR_PRESETS = [
    { value: '#FF4466', label: 'Corail' },
    { value: '#F97316', label: 'Orange' },
    { value: '#EAB308', label: 'Jaune' },
    { value: '#16A34A', label: 'Vert' },
    { value: '#06B6D4', label: 'Cyan' },
    { value: '#2563EB', label: 'Bleu' },
    { value: '#7C3AED', label: 'Indigo' },
    { value: '#DB2777', label: 'Rose' },
];
