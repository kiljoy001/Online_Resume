// What a burden sounds like underfoot, when a fight begins on its floor, and
// from somewhere off in the dark.  k is retro-sfx.js's kit: tone(from, to,
// seconds, wave, volume, delay), noise(seconds, cutoff, volume, delay) and
// swell(notes, seconds, volume, delay).

const drip = (k, f, v, at = 0) => { k.tone(f, f * 1.9, 0.05, "sine", v, at); k.tone(f * 1.5, f * 2.4, 0.04, "sine", v * 0.5, at + 0.09); };
const toll = (k, f, v) => [1, 2.76, 5.4].forEach((m, i) => k.tone(f * m, f * m * 0.995, 2.6 / (i + 1), "sine", v / (i + 1)));

export const BURDEN_SOUNDS = {
    "rust-choir": {
        step: (k, j) => { k.tone(1240 * j, 1190 * j, 0.09, "triangle", 0.035, 0.01); k.noise(0.04, 3200 * j, 0.03); },
        fight: (k) => { toll(k, 146.83, 0.13); k.noise(0.05, 4200, 0.12); },
        far: {
            // One pipe finds its note, and another the wrong one.
            pipes: (k) => k.swell([146.83, 174.61, 207.65], 3.6, 0.022),
            bell: (k) => toll(k, 98, 0.045),
            iron: (k) => { k.tone(92, 71, 1.5, "sawtooth", 0.018); k.noise(0.9, 520, 0.02, 0.2); },
        },
    },
    "pale-brood": {
        step: (k, j) => { k.noise(0.09, 420 * j, 0.10); k.tone(210 * j, 120 * j, 0.05, "sine", 0.05, 0.05); },
        fight: (k) => { for (let i = 0; i < 9; i++) k.noise(0.014, 2600 + (i % 3) * 800, 0.10, i * 0.03); k.tone(880, 1174, 0.3, "triangle", 0.08, 0.1); },
        far: {
            // Something small calls, and is answered from inside the wall.
            mewl: (k) => { k.tone(740, 620, 0.35, "triangle", 0.028); k.tone(660, 540, 0.4, "triangle", 0.018, 0.7); },
            skitter: (k) => { for (let i = 0; i < 11; i++) k.noise(0.012, 2800 + (i % 4) * 500, 0.035 * (1 - i / 13), i * 0.05); },
            heart: (k) => [0, 0.24, 1.1, 1.34].forEach((t) => k.tone(58, 40, 0.16, "sine", 0.09, t)),
        },
    },
    "drowned-saint": {
        step: (k, j) => { k.noise(0.14, 760 * j, 0.10); k.noise(0.10, 1900 * j, 0.05, 0.04); drip(k, 900 * j, 0.02, 0.12); },
        fight: (k) => { k.noise(0.7, 480, 0.20); k.tone(174.61, 87.3, 0.6, "sine", 0.16); },
        far: {
            drips: (k) => { drip(k, 1050, 0.05); drip(k, 1400, 0.03, 0.8); drip(k, 880, 0.02, 1.3); },
            bubbles: (k) => { for (let i = 0; i < 6; i++) k.tone(240 + i * 55, 420 + i * 70, 0.06, "sine", 0.03, i * 0.11 + (i % 2) * 0.05); },
            // A hymn with water over it.
            hymn: (k) => { k.swell([174.61, 207.65, 261.63], 3.2, 0.018); k.swell([164.81, 196, 261.63], 3.0, 0.014, 2.4); },
        },
    },
    "ash-parliament": {
        step: (k, j) => { k.noise(0.12, 1500 * j, 0.06); k.noise(0.08, 2600 * j, 0.03, 0.05); },
        fight: (k) => [0, 0.16, 0.32].forEach((t) => { k.noise(0.05, 700, 0.24, t); k.tone(196, 110, 0.10, "square", 0.08, t); }),
        far: {
            // The house divides: a murmur, and a gavel to end it.
            murmur: (k) => { for (let i = 0; i < 9; i++) k.tone(130 + ((i * 53) % 7) * 11, 118 + ((i * 53) % 7) * 11, 0.18, "sawtooth", 0.010, i * 0.17); },
            gavel: (k) => [0, 0.34].forEach((t) => { k.noise(0.05, 620, 0.08, t); k.tone(170, 105, 0.09, "triangle", 0.05, t); }),
            settling: (k) => { k.noise(1.6, 2400, 0.018); k.noise(0.9, 1200, 0.014, 0.5); },
        },
    },
    "hollow-engine": {
        step: (k, j) => { k.tone(420 * j, 300 * j, 0.06, "square", 0.030); k.noise(0.05, 2300 * j, 0.06); },
        fight: (k) => { for (let i = 0; i < 7; i++) k.noise(0.03, 1300 + i * 260, 0.13, 0.32 * (1 - Math.pow(0.8, i)) * 2); k.tone(55, 110, 0.7, "sawtooth", 0.12); },
        far: {
            ticking: (k) => { for (let i = 0; i < 7; i++) k.noise(0.012, i % 2 ? 2400 : 3000, 0.05, i * 0.28); },
            steam: (k) => { k.noise(1.1, 3600, 0.035); k.noise(0.5, 1800, 0.02, 0.1); },
            shaft: (k) => { k.tone(41.2, 55, 1.4, "square", 0.030); k.tone(55, 41.2, 1.2, "square", 0.022, 1.4); },
        },
    },
    "unlit-flock": {
        // Down on the stone: the step hardly sounds.
        step: (k, j) => { k.noise(0.10, 520 * j, 0.05); },
        fight: (k) => { for (let i = 0; i < 8; i++) k.noise(0.05, 900 + (i % 2) * 500, 0.15 * (1 - i / 11), i * 0.065); k.tone(1318, 880, 0.35, "sawtooth", 0.05, 0.05); },
        far: {
            wings: (k) => { for (let i = 0; i < 7; i++) k.noise(0.05, 700 + (i % 2) * 350, 0.05 * (1 - i / 9), i * 0.10); },
            call: (k) => { k.tone(880, 660, 0.22, "sawtooth", 0.014); k.tone(830, 600, 0.30, "sawtooth", 0.012, 0.34); },
            // The dark draws in its breath.
            hush: (k) => { k.noise(1.4, 300, 0.035); k.tone(73.4, 65.4, 1.6, "sine", 0.03, 0.2); },
        },
    },
};

export const FAR_FIRST = 9, FAR_LEAST = 14, FAR_MOST = 34;	// seconds

// When the next far-off sound comes and which: call it every frame with the
// time and the floor's burden, "" where there is none to hear.  It never
// gives the same one twice running.
export function createFarOff(random = Math.random) {
    let burden = "", next = 0, last = "";
    return (now, slug) => {
        if (slug !== burden) {
            burden = slug;
            next = now + FAR_FIRST;
            last = "";
        }
        const set = BURDEN_SOUNDS[burden];
        if (!set || now < next) return "";
        next = now + FAR_LEAST + random() * (FAR_MOST - FAR_LEAST);
        const names = Object.keys(set.far).filter((n) => n !== last);
        return last = names[Math.floor(random() * names.length)];
    };
}
