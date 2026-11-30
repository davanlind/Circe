import type { AircraftCategory } from '@openfamily/shared';

// Reference data for the overhead flight tracker (lib/flightTracker): airline
// names by ICAO callsign prefix, friendly names for common aircraft types, and
// the silhouette each aircraft is drawn with. Kept short and local, weighted
// towards what flies over Melbourne; anything unknown falls back to what
// hexdb.io or the ADS-B feed says.

/** ICAO airline designator (the letters of an airline callsign) → name. */
const AIRLINES: Record<string, string> = {
    QFA: 'Qantas',
    QLK: 'QantasLink',
    QJE: 'QantasLink',
    NWK: 'QantasLink',
    JST: 'Jetstar',
    VOZ: 'Virgin Australia',
    VAU: 'Virgin Australia',
    RXA: 'Rex',
    UTY: 'Alliance Airlines',
    ANZ: 'Air New Zealand',
    FJI: 'Fiji Airways',
    ANG: 'Air Niugini',
    ACI: 'Aircalin',
    UAE: 'Emirates',
    QTR: 'Qatar Airways',
    ETD: 'Etihad Airways',
    SIA: 'Singapore Airlines',
    TGW: 'Scoot',
    MAS: 'Malaysia Airlines',
    AXM: 'AirAsia',
    XAX: 'AirAsia X',
    THA: 'Thai Airways',
    CPA: 'Cathay Pacific',
    CES: 'China Eastern',
    CSN: 'China Southern',
    CCA: 'Air China',
    CHH: 'Hainan Airlines',
    CXA: 'Xiamen Airlines',
    SCO: 'Scoot',
    KAL: 'Korean Air',
    AAR: 'Asiana Airlines',
    JAL: 'Japan Airlines',
    ANA: 'All Nippon Airways',
    EVA: 'EVA Air',
    CAL: 'China Airlines',
    PAL: 'Philippine Airlines',
    CEB: 'Cebu Pacific',
    GIA: 'Garuda Indonesia',
    BTK: 'Batik Air',
    HVN: 'Vietnam Airlines',
    VJC: 'VietJet Air',
    ALK: 'SriLankan Airlines',
    AIC: 'Air India',
    UAL: 'United Airlines',
    AAL: 'American Airlines',
    DAL: 'Delta Air Lines',
    ACA: 'Air Canada',
    LAN: 'LATAM',
    ASY: 'Royal Australian Air Force',
    FDX: 'FedEx',
    UPS: 'UPS Airlines',
    TFX: 'Toll Aviation',
};

/** ICAO type designator → the name people know the aircraft by. */
const TYPE_NAMES: Record<string, string> = {
    A319: 'Airbus A319',
    A320: 'Airbus A320',
    A20N: 'Airbus A320neo',
    A321: 'Airbus A321',
    A21N: 'Airbus A321neo',
    BCS1: 'Airbus A220-100',
    BCS3: 'Airbus A220-300',
    A332: 'Airbus A330-200',
    A333: 'Airbus A330-300',
    A339: 'Airbus A330-900neo',
    A343: 'Airbus A340-300',
    A346: 'Airbus A340-600',
    A359: 'Airbus A350-900',
    A35K: 'Airbus A350-1000',
    A388: 'Airbus A380-800',
    B737: 'Boeing 737-700',
    B738: 'Boeing 737-800',
    B739: 'Boeing 737-900',
    B38M: 'Boeing 737 MAX 8',
    B39M: 'Boeing 737 MAX 9',
    B744: 'Boeing 747-400',
    B748: 'Boeing 747-8',
    B752: 'Boeing 757-200',
    B763: 'Boeing 767-300',
    B772: 'Boeing 777-200',
    B77L: 'Boeing 777-200LR',
    B77W: 'Boeing 777-300ER',
    B788: 'Boeing 787-8',
    B789: 'Boeing 787-9',
    B78X: 'Boeing 787-10',
    E190: 'Embraer E190',
    E195: 'Embraer E195',
    E290: 'Embraer E190-E2',
    F100: 'Fokker 100',
    F70: 'Fokker 70',
    DH8C: 'Dash 8-300',
    DH8D: 'Dash 8-400',
    AT72: 'ATR 72',
    AT76: 'ATR 72-600',
    SF34: 'Saab 340',
    C150: 'Cessna 150',
    C152: 'Cessna 152',
    C172: 'Cessna 172 Skyhawk',
    C182: 'Cessna 182 Skylane',
    C206: 'Cessna 206',
    C208: 'Cessna 208 Caravan',
    C210: 'Cessna 210',
    PA28: 'Piper PA-28',
    P28A: 'Piper PA-28 Cherokee',
    PA44: 'Piper Seminole',
    SR20: 'Cirrus SR20',
    SR22: 'Cirrus SR22',
    DA40: 'Diamond DA40',
    DA42: 'Diamond DA42',
    GA8: 'GippsAero Airvan',
    PC12: 'Pilatus PC-12',
    PC24: 'Pilatus PC-24',
    BE20: 'King Air 200',
    B350: 'King Air 350',
    C56X: 'Citation Excel',
    C68A: 'Citation Latitude',
    CL60: 'Challenger 600',
    GLEX: 'Bombardier Global Express',
    GLF6: 'Gulfstream G650',
    B06: 'Bell 206',
    B407: 'Bell 407',
    B412: 'Bell 412',
    B429: 'Bell 429',
    EC30: 'Airbus H130',
    EC35: 'Airbus H135',
    EC45: 'Airbus H145',
    AS50: 'Airbus H125 Squirrel',
    AS65: 'Airbus AS365 Dauphin',
    A109: 'Leonardo AW109',
    A139: 'Leonardo AW139',
    A169: 'Leonardo AW169',
    S76: 'Sikorsky S-76',
    S92: 'Sikorsky S-92',
    R22: 'Robinson R22',
    R44: 'Robinson R44',
    R66: 'Robinson R66',
};

const HEAVY_TYPES = new Set([
    'A306', 'A30B', 'A310', 'A332', 'A333', 'A337', 'A338', 'A339', 'A342', 'A343', 'A345', 'A346',
    'A359', 'A35K', 'A388', 'B742', 'B744', 'B748', 'B74F', 'B762', 'B763', 'B764', 'B772', 'B773',
    'B77L', 'B77W', 'B778', 'B779', 'B788', 'B789', 'B78X', 'IL76', 'IL96', 'MD11', 'C17', 'A400',
    'K35R', 'A3ST', 'BLCF',
]);

const HELICOPTER_TYPES = new Set([
    'B06', 'B06T', 'B407', 'B412', 'B429', 'B505', 'EC20', 'EC30', 'EC35', 'EC45', 'EC55', 'EC75',
    'AS32', 'AS50', 'AS55', 'AS65', 'A109', 'A119', 'A139', 'A149', 'A169', 'A189', 'S76', 'S92',
    'R22', 'R44', 'R66', 'H160', 'H500', 'MD60', 'BK17', 'UH60', 'H60', 'NH90', 'MI8', 'EXPL',
]);

const LIGHT_TYPES = new Set([
    'C150', 'C152', 'C162', 'C170', 'C172', 'C177', 'C180', 'C182', 'C185', 'C206', 'C210', 'P210',
    'PA18', 'PA20', 'PA22', 'PA24', 'PA28', 'P28A', 'P28B', 'P28R', 'PA32', 'PA34', 'PA38', 'PA44',
    'PA46', 'BE33', 'BE35', 'BE36', 'BE55', 'BE58', 'BE76', 'SR20', 'SR22', 'S22T', 'DA20', 'DA40',
    'DA42', 'DA62', 'GA8', 'J3', 'RV6', 'RV7', 'RV8', 'RV9', 'RV10', 'TAMP', 'TB20', 'M20P', 'M20T',
    'AA5', 'CH60', 'JAB4', 'JABI', 'GLID', 'ULAC', 'TOBA', 'P92', 'SIRA', 'C42', 'CT4',
]);

/** "QFA401" → yes; "VHJZQ", "POL31" → no. */
export const isAirlineCallsign = (callsign: string | null): callsign is string =>
    Boolean(callsign && /^[A-Z]{3}\d{1,4}[A-Z]{0,2}$/.test(callsign));

/** "JETSTAR AIRWAYS PTY LIMITED" → "Jetstar Airways". */
export const tidyName = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    const cleaned = raw
        .replace(/\b(PTY\.?|PROPRIETARY|LIMITED|LTD\.?|INC\.?|LLC|CORP(ORATION)?\.?|CO\.?)\b/gi, '')
        .replace(/[\s,]+$/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    if (!cleaned) return null;
    // Leave mixed-case names alone ("Qantas Airways"); only shout-case is softened.
    if (cleaned !== cleaned.toUpperCase()) return cleaned.slice(0, 80);
    return cleaned
        .toLowerCase()
        .replace(/(^|[\s\-/(])([a-z])/g, (_m, lead: string, letter: string) => lead + letter.toUpperCase())
        .slice(0, 80);
};

/** The airline of a callsign, from its first three letters. */
export const airlineForCallsign = (callsign: string | null): string | null =>
    isAirlineCallsign(callsign) ? AIRLINES[callsign.slice(0, 3)] ?? null : null;

export const airlineForCode = (code: string | null | undefined): string | null =>
    code ? AIRLINES[code.toUpperCase()] ?? null : null;

export const typeNameFor = (typeCode: string | null): string | null =>
    typeCode ? TYPE_NAMES[typeCode.toUpperCase()] ?? null : null;

/**
 * The silhouette: from the ADS-B emitter category first (A5 heavy, A7
 * rotorcraft, A1 light...), then from the type designator, else an airliner.
 * With neither (no emitter category, no type, or the "no information" A0),
 * nobody knows what it is: `unknown`.
 */
export const categorize = (emitterCategory: string | null, typeCode: string | null): AircraftCategory => {
    const type = typeCode?.toUpperCase() ?? '';
    if (emitterCategory === 'A7' || HELICOPTER_TYPES.has(type)) return 'helicopter';
    if (emitterCategory === 'A5' || HEAVY_TYPES.has(type)) return 'heavy';
    if (LIGHT_TYPES.has(type)) return 'light';
    if (emitterCategory && ['A1', 'B1', 'B4', 'B6'].includes(emitterCategory)) return 'light';
    if (!type && (!emitterCategory || emitterCategory === 'A0')) return 'unknown';
    return 'narrowbody';
};
