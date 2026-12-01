// Product names, compared the way a person would: "Woolworths Full Cream Milk
// 2L" and "milk" are the same thing to buy, "Bananas" and "banana" too. Used to
// match receipt lines to the shopping list and to group purchases for Smart
// Restock (lib/restock). Pure functions, no database.

// Store brands and filler words that say nothing about what the product is.
const NOISE_WORDS = new Set([
    'woolworths', 'woolies', 'ww', 'coles', 'aldi', 'iga', 'costco', 'kirkland', 'signature',
    'homebrand', 'essentials', 'macro', 'select', 'farmers', 'market',
    'the', 'a', 'an', 'of', 'and', 'with', 'in', 'pk', 'pack', 'each', 'ea', 'bag', 'bottle', 'tub', 'box',
    'value', 'fresh', 'family', 'size', 'large', 'small', 'medium', 'approx',
]);

// Sizes and counts: 2l, 500 g, 1.5kg, 6pk, x12, 12x...
const SIZE_PATTERN = /\b\d+(?:[.,]\d+)?\s*(?:kg|g|gm|gms|mg|l|lt|ltr|litre|litres|liter|ml|pk|pack|x|ea|each|cm|m)?\b|\bx\s*\d+\b/g;

// Plurals in -ies whose singular ends in -ie, not -y.
const IE_PLURALS = new Set(['cookies', 'brownies', 'smoothies', 'pies', 'veggies', 'goodies', 'beanies', 'hotties', 'sausies']);

/** One word, made singular the simple English way. */
const singular = (word: string): string => {
    if (word.length <= 3) return word;
    if (IE_PLURALS.has(word)) return word.slice(0, -1);
    if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
    if (/(?:ches|shes|sses|xes|zes|oes)$/.test(word)) return word.slice(0, -2);
    if (word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us')) return word.slice(0, -1);
    return word;
};

/**
 * The name reduced to what the product is: lower case, no accents, no sizes,
 * no store brands or packaging words, each word singular. "WW Bananas 1KG" and
 * "banana" both become "banana". Never empty when the name has a letter in it:
 * a name made only of noise keeps its plain words.
 */
export const normaliseItemName = (name: string): string => {
    const plain = String(name ?? '')
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/\([^)]*\)/g, ' ')
        .replace(/&/g, ' and ');
    const words = plain
        .replace(SIZE_PATTERN, ' ')
        .replace(/[^a-z0-9]+/g, ' ')
        .split(' ')
        .filter((word) => word && !/^\d+$/.test(word));
    const meaningful = words.filter((word) => !NOISE_WORDS.has(word));
    const kept = meaningful.length > 0 ? meaningful.map(singular) : words;
    return kept.join(' ').trim().slice(0, 120);
};

const bigrams = (text: string): string[] => {
    const squeezed = ` ${text} `;
    const pairs: string[] = [];
    for (let index = 0; index < squeezed.length - 1; index += 1) pairs.push(squeezed.slice(index, index + 2));
    return pairs;
};

/** Dice coefficient of the letter pairs: forgiving of typos and abbreviations. */
const dice = (a: string, b: string): number => {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const left = bigrams(a);
    const right = new Map<string, number>();
    for (const pair of bigrams(b)) right.set(pair, (right.get(pair) ?? 0) + 1);
    let shared = 0;
    for (const pair of left) {
        const count = right.get(pair) ?? 0;
        if (count > 0) {
            shared += 1;
            right.set(pair, count - 1);
        }
    }
    return (2 * shared) / (left.length + bigrams(b).length);
};

/**
 * How alike two product names are, from 0 to 1, after normalising both. Every
 * word of the shorter name found in the longer one scores high when it holds
 * the longer name's last word, which in English says what the thing is: "milk"
 * matches "full cream milk" (0.87) but not "milk chocolate". Otherwise the
 * letters are compared, which forgives typos and abbreviations.
 */
export const itemSimilarity = (left: string, right: string): number => {
    const a = normaliseItemName(left);
    const b = normaliseItemName(right);
    if (!a || !b) return 0;
    if (a === b) return 1;
    const wordsA = a.split(' ');
    const wordsB = b.split(' ');
    const [shorter, longerWords] = wordsA.length <= wordsB.length ? [wordsA, wordsB] : [wordsB, wordsA];
    const longer = new Set(longerWords);
    const contained = shorter.filter((word) => longer.has(word)).length;
    const head = longerWords[longerWords.length - 1];
    let containment: number;
    if (contained === shorter.length && shorter.includes(head)) {
        // The more of the longer name the shorter one covers, the surer.
        containment = 0.8 + 0.2 * (shorter.length / Math.max(longer.size, 1));
    } else {
        containment = 0.55 * (contained / shorter.length);
    }
    return Math.max(containment, dice(a, b));
};

/** From this similarity on, two names are taken to be the same product. */
export const SAME_ITEM_THRESHOLD = 0.72;

/**
 * Pairs each candidate with at most one target, best matches first, so that
 * two receipt lines never tick off the same shopping item. Each pair scores at
 * least the threshold.
 */
export const matchItems = <C, T>(
    candidates: readonly C[],
    targets: readonly T[],
    namesOfCandidate: (candidate: C) => string[],
    nameOfTarget: (target: T) => string,
    threshold = SAME_ITEM_THRESHOLD,
): Array<{ candidate: C; target: T; score: number }> => {
    const pairs: Array<{ candidate: number; target: number; score: number }> = [];
    candidates.forEach((candidate, candidateIndex) => {
        const names = namesOfCandidate(candidate).filter(Boolean);
        targets.forEach((target, targetIndex) => {
            const score = Math.max(0, ...names.map((name) => itemSimilarity(name, nameOfTarget(target))));
            if (score >= threshold) pairs.push({ candidate: candidateIndex, target: targetIndex, score });
        });
    });
    pairs.sort((a, b) => b.score - a.score);
    const usedCandidates = new Set<number>();
    const usedTargets = new Set<number>();
    const chosen: Array<{ candidate: C; target: T; score: number }> = [];
    for (const pair of pairs) {
        if (usedCandidates.has(pair.candidate) || usedTargets.has(pair.target)) continue;
        usedCandidates.add(pair.candidate);
        usedTargets.add(pair.target);
        chosen.push({ candidate: candidates[pair.candidate], target: targets[pair.target], score: Math.round(pair.score * 100) / 100 });
    }
    return chosen;
};
