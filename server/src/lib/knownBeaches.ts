import type { BeachPopularityTier, CompassPoint } from '@openfamily/shared';

// Circe's own short list of well-known Victorian beaches: where they are, the
// way they face and how busy they usually are. It answers "Beaches you might
// like" without Gemini, and tells a looked-up beach which way it faces, which
// OpenStreetMap does not record.

export interface KnownBeach {
    name: string;
    region: string;
    latitude: number;
    longitude: number;
    facingDirection: CompassPoint;
    popularityTier: BeachPopularityTier;
    vibeNotes: string;
}

export const KNOWN_BEACHES: readonly KnownBeach[] = [
    { name: 'Half Moon Bay', region: 'Black Rock', latitude: -37.9688, longitude: 145.0108, facingDirection: 'W', popularityTier: 'local_favourite', vibeNotes: 'sheltered cove, calm bay water, sandstone cliffs, snorkelling' },
    { name: 'Brighton Beach', region: 'Brighton', latitude: -37.9291, longitude: 144.9898, facingDirection: 'W', popularityTier: 'popular_hub', vibeNotes: 'bathing boxes, long sandy stretch, city skyline views' },
    { name: 'St Kilda Beach', region: 'St Kilda', latitude: -37.8681, longitude: 144.9742, facingDirection: 'W', popularityTier: 'popular_hub', vibeNotes: 'pier, cafes, lively, long sandy beach' },
    { name: 'Mordialloc Beach', region: 'Mordialloc', latitude: -38.0054, longitude: 145.0810, facingDirection: 'SW', popularityTier: 'local_favourite', vibeNotes: 'creek mouth, pier, family friendly, calm bay water' },
    { name: 'Frankston Beach', region: 'Frankston', latitude: -38.1491, longitude: 145.1144, facingDirection: 'W', popularityTier: 'popular_hub', vibeNotes: 'long sandy beach, pier, waterfront cafes, calm water' },
    { name: 'Mills Beach', region: 'Mornington', latitude: -38.2116, longitude: 145.0479, facingDirection: 'NW', popularityTier: 'local_favourite', vibeNotes: 'bathing boxes, shallow calm water, rock pools' },
    { name: 'Rosebud Beach', region: 'Rosebud', latitude: -38.3544, longitude: 144.9028, facingDirection: 'N', popularityTier: 'popular_hub', vibeNotes: 'shallow calm water, foreshore, family friendly' },
    { name: 'Sorrento Front Beach', region: 'Sorrento', latitude: -38.3390, longitude: 144.7425, facingDirection: 'N', popularityTier: 'popular_hub', vibeNotes: 'pier, shallow calm bay, village cafes' },
    { name: 'Portarlington Beach', region: 'Bellarine Peninsula', latitude: -38.1120, longitude: 144.6520, facingDirection: 'N', popularityTier: 'local_favourite', vibeNotes: 'pier, calm shallow water, quiet town feel' },
    { name: 'Williamstown Beach', region: 'Williamstown', latitude: -37.8679, longitude: 144.8933, facingDirection: 'SW', popularityTier: 'local_favourite', vibeNotes: 'grassy foreshore, calm bay water, historic seaside' },
    { name: 'Altona Beach', region: 'Altona', latitude: -37.8713, longitude: 144.8336, facingDirection: 'SE', popularityTier: 'local_favourite', vibeNotes: 'long pier, shallow calm water, foreshore path' },
    { name: 'Point Leo Beach', region: 'Mornington Peninsula', latitude: -38.4236, longitude: 145.0735, facingDirection: 'S', popularityTier: 'local_favourite', vibeNotes: 'surf beach, wide sand, rock platforms' },
    { name: 'Shoreham Beach', region: 'Mornington Peninsula', latitude: -38.4345, longitude: 145.0500, facingDirection: 'S', popularityTier: 'hidden_gem', vibeNotes: 'quiet, rock pools, bush backdrop' },
    { name: 'Torquay Front Beach', region: 'Surf Coast', latitude: -38.3339, longitude: 144.3266, facingDirection: 'SE', popularityTier: 'popular_hub', vibeNotes: 'patrolled, gentle waves, family crowd' },
    { name: 'Lorne Beach', region: 'Great Ocean Road', latitude: -38.5381, longitude: 143.9772, facingDirection: 'E', popularityTier: 'popular_hub', vibeNotes: 'patrolled, pier, cafes, forest backdrop' },
];

const plainName = (name: string): string =>
    name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
        .replace(/\bsaint\b/g, 'st')
        .replace(/\bbeach\b/g, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

/** "St Kilda" and "st. kilda beach" are one beach. */
export const sameBeach = (a: string, b: string): boolean => {
    const left = plainName(a);
    return left !== '' && left === plainName(b);
};

/** Roughly, in kilometres: enough to tell "there" from "the other side of the bay". */
export const kilometresBetween = (
    a: { latitude: number; longitude: number },
    b: { latitude: number; longitude: number },
): number => {
    const rad = Math.PI / 180;
    const x = (b.longitude - a.longitude) * Math.cos(((a.latitude + b.latitude) / 2) * rad);
    return Math.hypot(x, b.latitude - a.latitude) * 111.2;
};

/** The saved beach this would be a double of: same name, and not two places that only share it. */
export const alreadySaved = <T extends { name: string; latitude: number | null; longitude: number | null }>(
    saved: readonly T[],
    beach: { name: string; latitude: number | null; longitude: number | null },
): T | null => saved.find((candidate) => {
    if (!sameBeach(candidate.name, beach.name)) return false;
    if (candidate.latitude === null || candidate.longitude === null || beach.latitude === null || beach.longitude === null) return true;
    return kilometresBetween(
        { latitude: candidate.latitude, longitude: candidate.longitude },
        { latitude: beach.latitude, longitude: beach.longitude },
    ) < 5;
}) ?? null;

/** The beach on Circe's list with this name, unless the place given is clearly somewhere else. */
export const knownBeach = (name: string, at?: { latitude: number; longitude: number } | null): KnownBeach | null =>
    KNOWN_BEACHES.find((beach) => sameBeach(beach.name, name) && (!at || kilometresBetween(beach, at) < 5)) ?? null;
