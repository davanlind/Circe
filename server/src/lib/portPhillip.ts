// Circe: whose waves are they? Open-Meteo's marine model answers for the nearest
// sea cell, some 8 km wide. On the inner shore of the Mornington Peninsula
// (Rosebud, Rye, Sorrento front beach) that cell is across the land, in Bass
// Strait: 1.7 m of ocean swell for a bay that is flat. A beach that looks out
// on Port Phillip therefore only takes readings from inside Port Phillip.

interface Point {
    latitude: number;
    longitude: number;
}

/** The shore of Port Phillip and Corio Bay, clockwise from Point Lonsdale: [latitude, longitude]. */
const SHORE: ReadonlyArray<readonly [number, number]> = [
    [-38.290, 144.612], [-38.265, 144.668], [-38.172, 144.722], [-38.142, 144.718], [-38.110, 144.655], [-38.098, 144.620],
    [-38.145, 144.365], [-38.080, 144.385], [-38.050, 144.450], [-38.092, 144.510], [-37.975, 144.700], [-37.866, 144.825],
    [-37.866, 144.900], [-37.842, 144.940], [-37.866, 144.976], [-37.920, 144.986], [-37.975, 145.016], [-38.008, 145.086],
    [-38.145, 145.122], [-38.190, 145.072], [-38.215, 145.034], [-38.280, 145.000], [-38.315, 144.992], [-38.335, 144.966],
    [-38.356, 144.900], [-38.371, 144.820], [-38.363, 144.778], [-38.340, 144.742], [-38.317, 144.710], [-38.300, 144.650],
];

export const inPortPhillip = ({ latitude, longitude }: Point): boolean => {
    let inside = false;
    SHORE.forEach(([lat, lon], index) => {
        const [lat2, lon2] = SHORE[(index + SHORE.length - 1) % SHORE.length];
        if ((lat > latitude) !== (lat2 > latitude) && longitude < ((lon2 - lon) * (latitude - lat)) / (lat2 - lat) + lon) inside = !inside;
    });
    return inside;
};

/** The water in front of a beach: 2.5 km out, the way it faces. */
const waterOff = ({ latitude, longitude }: Point, facingDeg: number): Point => {
    const facing = (facingDeg * Math.PI) / 180;
    const north = 2.5 / 111.2;
    return {
        latitude: latitude + north * Math.cos(facing),
        longitude: longitude + (north * Math.sin(facing)) / Math.cos((latitude * Math.PI) / 180),
    };
};

/** The sea was read in the ocean, and the beach is on the bay. */
export const isOceanReadingForBay = (beach: Point, facingDeg: number, cell: Point | null): boolean =>
    cell !== null && !inPortPhillip(cell) && inPortPhillip(waterOff(beach, facingDeg));
