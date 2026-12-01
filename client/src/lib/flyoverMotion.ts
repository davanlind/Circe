import type { FlightAircraft } from '@openfamily/shared';

/**
 * Motion for the flyover overlay (components/flights/FlyoverSky): which
 * aircraft to draw, and where each one is at any instant between two answers.
 *
 * Positions arrive every 10 s (Home Assistant's Flightradar24 sensor itself
 * refreshes every 10 to 30 s). Between them, each aircraft is dead-reckoned:
 * carried from its last reported position along its track at its ground
 * speed, frame by frame. When a new position arrives, the aircraft does not
 * jump to it: the gap between where it was drawn and where the new report puts
 * it becomes a correction that melts away over about a second, and its nose
 * turns the short way round to the new heading.
 *
 * Coordinates are kilometres east and north of home; times are this device's
 * Date.now(), the clock FlightFeed.receivedAt uses.
 */

/** The overlay maps this radius around home onto the screen unless the family chose another. */
export const FLYOVER_DEFAULT_RADIUS_KM = 8;
/** Below this, an aircraft is taxiing, parked or landing: not a flyover. */
export const FLYOVER_MIN_ALTITUDE_FT = 500;
/** At most this many aircraft at once, the closest first. */
export const FLYOVER_MAX_AIRCRAFT = 4;
/** Fade in on arrival, out on departure (ms). */
export const FLYOVER_FADE_MS = 1200;
/** Dead reckoning stops this long after a position report (s); the aircraft then fades. */
export const MAX_EXTRAPOLATION_SEC = 90;

const KTS_TO_KM_PER_SEC = 1.852 / 3600;
const RAD = Math.PI / 180;
/** Time constant of the correction after a new report (ms). */
const RECONCILE_MS = 900;
/** A correction larger than this (km) is a new picture, not drift: the aircraft is placed at once. */
const SNAP_KM = 2.5;
/** Time constant of the nose turning to a new heading (ms). */
const TURN_MS = 700;
/** The last stretch of the radius over which an aircraft fades in or out (share of the radius). */
const EDGE_FADE = 0.12;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** Airborne, at or above the altitude floor (500 ft unless Settings says otherwise), inside the radius: the closest four. */
export const selectFlyoverAircraft = (
    aircraft: readonly FlightAircraft[],
    radiusKm: number,
    max: number = FLYOVER_MAX_AIRCRAFT,
    minAltitudeFt: number = FLYOVER_MIN_ALTITUDE_FT
): FlightAircraft[] =>
    aircraft
        .filter((plane) => !plane.onGround
            && plane.altitudeFt !== null
            && plane.altitudeFt >= minAltitudeFt
            && plane.distanceKm <= radiusKm)
        .sort((a, b) => a.distanceKm - b.distanceKm)
        .slice(0, max);

/** What the small tag beside an aircraft says. */
export const flyoverLabel = (aircraft: FlightAircraft): string | null =>
    aircraft.flightNumber ?? aircraft.callsign ?? aircraft.registration ?? null;

export interface FlyoverTrack {
    key: string;
    aircraft: FlightAircraft;
    /** The last report: where (km east/north of home) and when (device ms). */
    fixEast: number;
    fixNorth: number;
    fixAt: number;
    /** Velocity along the track (km/s). */
    velEast: number;
    velNorth: number;
    /** What is left of the jump avoided at the last report, fading from corrAt. */
    corrEast: number;
    corrNorth: number;
    corrAt: number;
    /** The drawn heading (degrees, unwrapped so it can turn the short way), and the reported one. */
    heading: number;
    targetHeading: number;
    lastFrameAt: number;
    enteredAt: number;
    /** When it stopped qualifying (left the radius, landed, lost to a closer aircraft). */
    leftAt: number | null;
}

/** The report as a position, a time and a velocity. */
const fixOf = (aircraft: FlightAircraft, receivedAt: number) => {
    const bearing = aircraft.bearingDeg * RAD;
    const moving = !aircraft.onGround && aircraft.groundSpeedKts !== null && aircraft.groundSpeedKts > 0 && aircraft.trackDeg !== null;
    const speed = moving ? aircraft.groundSpeedKts! * KTS_TO_KM_PER_SEC : 0;
    const track = (aircraft.trackDeg ?? 0) * RAD;
    return {
        fixEast: aircraft.distanceKm * Math.sin(bearing),
        fixNorth: aircraft.distanceKm * Math.cos(bearing),
        fixAt: receivedAt - Math.max(0, aircraft.positionAgeSec) * 1000,
        velEast: speed * Math.sin(track),
        velNorth: speed * Math.cos(track),
    };
};

type Fix = ReturnType<typeof fixOf>;

/** Dead reckoning alone: the report carried forward, for at most MAX_EXTRAPOLATION_SEC. */
const reckon = (fix: Fix, now: number): { east: number; north: number } => {
    const seconds = Math.min(MAX_EXTRAPOLATION_SEC, Math.max(0, (now - fix.fixAt) / 1000));
    return { east: fix.fixEast + fix.velEast * seconds, north: fix.fixNorth + fix.velNorth * seconds };
};

/** Where to draw the aircraft now: dead reckoning plus what remains of the correction. */
export const positionAt = (track: FlyoverTrack, now: number): { east: number; north: number } => {
    const base = reckon(track, now);
    const left = Math.exp(-Math.max(0, now - track.corrAt) / RECONCILE_MS);
    return { east: base.east + track.corrEast * left, north: base.north + track.corrNorth * left };
};

/** The same direction as `to`, written as close to `from` as possible (350° to 10° is +20°). */
const nearestTurn = (from: number, to: number): number => from + ((((to - from) % 360) + 540) % 360) - 180;

export const startTrack = (aircraft: FlightAircraft, receivedAt: number, now: number): FlyoverTrack => {
    const heading = aircraft.trackDeg ?? 0;
    return {
        key: aircraft.hex,
        aircraft,
        ...fixOf(aircraft, receivedAt),
        corrEast: 0,
        corrNorth: 0,
        corrAt: now,
        heading,
        targetHeading: heading,
        lastFrameAt: now,
        enteredAt: now,
        leftAt: null,
    };
};

/** A new report for a drawn aircraft: keep it where it is, and let it drift to the truth. */
export const updateTrack = (track: FlyoverTrack, aircraft: FlightAircraft, receivedAt: number, now: number): void => {
    const shown = positionAt(track, now);
    const fix = fixOf(aircraft, receivedAt);
    const truth = reckon(fix, now);
    let corrEast = shown.east - truth.east;
    let corrNorth = shown.north - truth.north;
    if (Math.hypot(corrEast, corrNorth) > SNAP_KM) {
        corrEast = 0;
        corrNorth = 0;
    }
    Object.assign(track, fix, { aircraft, corrEast, corrNorth, corrAt: now });
    if (aircraft.trackDeg !== null) track.targetHeading = nearestTurn(track.heading, aircraft.trackDeg);
};

/** Turns the drawn nose toward the reported heading; call once a frame. */
export const advanceHeading = (track: FlyoverTrack, now: number): number => {
    const elapsed = Math.max(0, now - track.lastFrameAt);
    track.lastFrameAt = now;
    track.heading += (track.targetHeading - track.heading) * (1 - Math.exp(-elapsed / TURN_MS));
    return track.heading;
};

/**
 * 0 to 1: fades in on arrival and out on departure, near the edge of the
 * radius, and when reports stopped coming long ago.
 */
export const opacityAt = (track: FlyoverTrack, now: number, distanceKm: number, radiusKm: number): number => {
    const arriving = clamp01((now - track.enteredAt) / FLYOVER_FADE_MS);
    const leaving = track.leftAt === null ? 1 : clamp01(1 - (now - track.leftAt) / FLYOVER_FADE_MS);
    const edge = clamp01((radiusKm - distanceKm) / (radiusKm * EDGE_FADE));
    const silent = clamp01((MAX_EXTRAPOLATION_SEC + 5 - (now - track.fixAt) / 1000) / 5);
    return arriving * leaving * edge * silent;
};

/** Done fading out: the track can go. */
export const trackFinished = (track: FlyoverTrack, now: number): boolean =>
    (track.leftAt !== null && now - track.leftAt >= FLYOVER_FADE_MS)
    || (now - track.fixAt) / 1000 > MAX_EXTRAPOLATION_SEC + 5;

/**
 * Pixels per km: the radius reaches the nearer screen edge, so the whole circle
 * around home is on screen (home at the centre, north up).
 */
export const pixelsPerKm = (width: number, height: number, radiusKm: number): number =>
    (Math.min(width, height) / 2) / Math.max(radiusKm, 0.5);
