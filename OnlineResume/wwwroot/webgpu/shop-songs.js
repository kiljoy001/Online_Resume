// The shops' songs.  Each trade has a set of four grown from the same opening
// notes: one for poor shelves, one for a plain day, one for rich shelves, and
// a quick one for when the party comes in with good gear to sell.  The game
// says which it is (Game->shopair).  The general store's plain day and the
// camp trader's are older songs, in nes-bgm.js (shop, camp).  All our own.

import { song } from "./burden-songs.js?v=3";

// ---- The smithy: D A B A, and a hammer on the beat ----------------------------
const smithLow = song({ tempo: 92, sections: [
    { chords: "Bm Bm G F# Bm Em F# Bm", harm: "..0...1.", bass: "r_____5_", drum: ["1.......", "1...3..."],
        tune: `B4/4 F#4/4 | G4/2 F#4/6 | B4/2 D5/2 B4/4 | A#4/6 -/2
               D5/4 B4/4 | G4/3 A4 B4/4 | C#5/2 B4/2 A#4/2 F#4/2 | B4/6 -/2` },
    { chords: "G D Em Bm G Em F# F#", harm: "0___1___", bass: "r___5___", drum: ["1...3...", "1..3..3."],
        tune: `D5/4 B4/4 | A4/6 F#4/2 | G4/2 B4/2 E5/4 | D5/6 -/2
               B4/3 A4 G4/4 | E4/2 G4/2 B4/4 | A#4/4 C#5/4 | F#4/6 -/2` }] });
const smithFair = song({ tempo: 116, sections: [
    { chords: "D D G A D Bm A D", harm: ".0.1.0.2", bass: "r..5r...", drum: ["1.3.2.3.", "1.3.2.22"],
        tune: `D5/3 A4 D5/2 F#5/2 | A5/2 F#5/4 D5/2 | B4/3 D5 G5/4 | E5/6 -/2
               D5/3 A4 D5/2 F#5/2 | B5/2 A5/2 F#5/4 | E5/3 F#5 E5/2 C#5/2 | D5/6 -/2` },
    { chords: "G D Em A Bm G A A", harm: "0.1.2.1.", bass: "r.5.r.5.", drum: ["1.3.2.3.", "1.2.2.22"],
        tune: `G5/3 F#5 G5/2 B5/2 | A5/2 F#5/4 D5/2 | E5/3 F#5 G5/2 E5/2 | C#5/6 A4/2
               D5/3 E5 F#5/4 | G5/2 D5/2 B4/4 | C#5/2 E5/2 A5/2 G5/2 | E5/4 C#5/4` }] });
const smithHigh = song({ tempo: 126, sections: [
    { chords: "D A G D Bm F#m G A", harm: "0_1_2_3_", bass: "r.r.5.r.", drum: ["1.332.33", "1.332222"],
        tune: `D5/2 A5/4 F#5/2 | E5/3 F#5 E5/2 C#5/2 | B4/2 D5/2 G5/2 B5/2 | A5/6 F#5/2
               D6/3 C#6 B5/4 | A5/2 F#5/2 C#5/4 | B4/2 D5/2 G5/2 F#5/2 | E5/6 -/2` },
    { chords: "D A G D Em D A D", harm: "0_1_2_3_", bass: "r.r.5.r.", drum: ["1.332.33", "1.222222"],
        tune: `D5/2 A5/4 F#5/2 | E5/3 F#5 A5/2 C#6/2 | D6/2 B5/2 G5/2 B5/2 | A5/6 F#5/2
               G5/3 A5 B5/2 G5/2 | A5/3 G5 F#5/2 D5/2 | E5/2 C#5/2 A4/2 C#5/2 | D5/6 -/2` },
    { chords: "G A F#m Bm Em A D A", harm: "012.012.", bass: "r_5_o_5_", drum: ["1.3.2.3.", "1.3.2222"],
        tune: `B5/4 G5/4 | C#6/4 A5/4 | A5/3 B5 C#6/2 A5/2 | B5/6 F#5/2
               G5/2 B5/2 E6/4 | C#6/3 B5 A5/4 | F#5/2 A5/2 D6/4 | C#6/4 A5/4` }] });
const smithLively = song({ tempo: 158, sections: [
    { chords: "D G D A D G A D", harm: ".0.1.2.1", bass: "r.5.r.5.", drum: ["1.231.23", "1.222222"],
        tune: `D5 E5 F#5/2 A5/2 F#5/2 | G5/2 B5 A5 G5/2 D5/2 | F#5 G5 A5/2 D6/2 A5/2 | E5/3 F#5 E5/4
               D5 E5 F#5/2 A5/2 D6/2 | B5/2 D6 B5 G5/2 B5/2 | A5 G5 F#5 E5 C#5/2 E5/2 | D5/4 -/4` },
    { chords: "Bm G D A Bm G A A", harm: "0.12.121", bass: "rr5.rr5.", drum: ["1.2.1.23", "1.221222"],
        tune: `B5/2 F#5 B5 D6/2 B5/2 | G5/2 B5/2 D6/4 | A5/2 F#5 A5 D6/2 A5/2 | C#6/2 B5 A5 E5/4
               D5 F#5 B5/2 F#5/2 D5/2 | G5 A5 B5/2 G5/2 D5/2 | E5 F#5 A5/2 C#6/2 A5/2 | E6/4 C#6/2 A5/2` },
    { chords: "D C G D D C A A", harm: "0..1..2.", bass: "r..r..r.", drum: ["1..2..13", "12121222"],
        tune: `D6/3 A5/3 F#5/2 | E5/3 G5/3 C6/2 | B5/3 G5/3 D5/2 | F#5/3 A5/3 D5/2
               D6/3 A5/3 F#5/2 | G5/3 E5/3 C5/2 | C#5 E5 A5/2 C#5 E5 A5/2 | C#6/2 A5/2 E5/2 C#5/2` }] });

// ---- The general store: D B D G, over a bossa ---------------------------------
const goodsLow = song({ tempo: 104, sections: [
    { chords: "Em Em Am B Em Am B Em", harm: "..0..1..", bass: "r__5r___", drum: ["1..3..3.", "1..3...."],
        tune: `B4/2 G4 B4 -/1 E5/3 | D5/3 B4/3 -/2 | C5/2 A4 C5 -/1 E5/3 | D#5/3 B4/3 -/2
               B4/2 G4 B4 -/1 G5/3 | E5/2 C5/2 A4/4 | B4/2 A4/2 F#4/2 D#4/2 | E4/6 -/2` },
    { chords: "C G Am Em C Am B B", harm: "0__1__2_", bass: "r__5r___", drum: ["1..3..3.", "1..3..33"],
        tune: `E5/3 G5 E5/4 | D5/4 B4/4 | C5/3 E5 C5/4 | B4/6 -/2
               G4/2 C5/2 E5/4 | E5/2 C5/2 A4/4 | F#4/2 B4/2 D#5/4 | F#5/4 -/4` }] });
const goodsHigh = song({ tempo: 146, sections: [
    { chords: "G Em C D G Em Am D", harm: ".0.12.1.", bass: "r..5r..5", drum: ["1.3213.3", "1.321.22"],
        tune: `D5/2 B4 D5 -/1 G5/2 B5 | B5/3 G5 E5/2 -/1 G5 | E5/2 C5 E5 -/1 G5/2 C6 | A5/3 F#5 D5/2 -/2
               D5/2 B4 D5 -/1 G5/2 B5 | E6/3 D6 B5/2 G5/2 | A5/2 C6/2 B5 A5 G5 E5 | F#5/2 A5/4 -/2` },
    { chords: "C D Bm Em Am D G G", harm: "0_12_12_", bass: "r..5r..5", drum: ["1.3213.3", "1.32.222"],
        tune: `C6/3 B5 G5/4 | A5/3 B5 D6/4 | B5/2 F#5/2 D5/2 F#5/2 | G5/6 -/2
               E5 A5 C6/2 E6/2 C6/2 | D6/3 C6 A5/2 F#5/2 | G5 A5 B5 D6 G5/2 B5/2 | G5/6 -/2` },
    { chords: "Eb F G G Eb F D D", harm: "0__1__2_", bass: "r..5r..5", drum: ["1..3..3.", "1.222222"],
        tune: `G5/3 Bb5/3 Eb6/2 | C6/3 A5/3 F5/2 | D5/3 G5/3 B5/2 | D6/6 -/2
               Bb5/3 G5/3 Eb5/2 | F5/3 A5/3 C6/2 | A5/3 F#5/3 D5/2 | F#5/2 A5/2 C6/2 A5/2` }] });
const goodsLively = song({ tempo: 176, sections: [
    { chords: "G C G D G C D G", harm: ".0.1.0.1", bass: "r.5.r.5.", drum: ["1.2.1.23", "1.2.1222"],
        tune: `D5 B4 D5 G5 -/1 B5/2 G5 | E5 C5 E5 G5 -/1 C6/2 G5 | D5 B4 D5 G5 B5 D6 B5 G5 | A5/2 F#5/2 D5/4
               D5 B4 D5 G5 -/1 B5/2 D6 | E6/2 C6 E6 G5/2 C6/2 | A5 B5 C6 A5 F#5 D5 E5 F#5 | G5/4 -/4` },
    { chords: "Em Bm C G Am Em D D", harm: ".0.1.2.1", bass: "r.5.r.5.", drum: ["1.231.23", "12121222"],
        tune: `E5/2 G5 B5 E6/2 B5/2 | D6/2 B5 F#5 D5/4 | C5 E5 G5 C6 E6/2 C6/2 | B5 G5 D5 B4 G5/4
               A5/2 E5 A5 C6/2 E6/2 | B5/2 G5/2 E5/4 | F#5 G5 A5 F#5 D5/2 F#5/2 | A5/2 C6/2 A5/2 F#5/2` }] });

// ---- The relief stall: C A F G, a soft waltz -----------------------------------
const reliefLow = song({ tempo: 80, bar: 6, bSectionRange: [48, 96], sections: [
    { chords: "Dm Dm Bb A Dm Gm A Dm", harm: "..0_1_", bass: "r_____", drum: "......",
        tune: `A4/4 F4/2 | D4/4 E4/2 | F4/2 D5/2 Bb4/2 | A4/4 -/2
               A4/4 F4/2 | G4/2 Bb4/2 D5/2 | C#5/4 E4/2 | D4/4 -/2` },
    { chords: "F C Gm Dm Bb F A A", harm: "..0_1_", bass: "r_____", drum: "......",
        tune: `C5/4 A4/2 | G4/4 E4/2 | Bb4/2 A4/2 G4/2 | F4/4 -/2
               D5/4 Bb4/2 | C5/2 A4/2 F4/2 | E4/2 G4/2 C#5/2 | A4/4 -/2` }] });
const reliefFair = song({ tempo: 104, bar: 6, bSectionRange: [48, 96], sections: [
    { chords: "F Dm Bb C F Dm Gm C", harm: "..1_2_", bass: "r_____", drum: ["1.3.3.", "1.3.33"],
        tune: `C5/4 A4/2 | F5/4 G5/2 | F5/2 D5/2 Bb4/2 | C5/4 -/2
               C5/4 A4/2 | F5/4 A5/2 | Bb5/2 A5/2 G5/2 | E5/4 -/2` },
    { chords: "Bb C Am Dm Bb F C F", harm: "0_1_2_", bass: "r___5_", drum: ["1.3.3.", "1....."],
        tune: `D5/2 F5/2 Bb5/2 | G5/4 E5/2 | C5/2 E5/2 A5/2 | F5/4 -/2
               D5/3 Eb5 F5/2 | A5/2 F5/2 C5/2 | E5/2 G5/2 Bb4/2 | A4/4 -/2` }] });
const reliefHigh = song({ tempo: 118, bar: 6, bSectionRange: [48, 96], sections: [
    { chords: "F C Dm Am Bb F Gm C", harm: "012321", bass: "r___5_", drum: ["1.3.3.", "1.3323"],
        tune: `C5/2 A5/2 F5/2 | G5/4 E5/2 | F5/2 A5/2 D6/2 | C6/4 A5/2
               Bb5/2 F5/2 D5/2 | C5/2 F5/2 A5/2 | Bb5/2 D6/2 Bb5/2 | G5/4 -/2` },
    { chords: "F C Dm Am Bb F C F", harm: "012321", bass: "r___5_", drum: ["1.3.3.", "1.3..."],
        tune: `C5/2 A5/2 F5/2 | G5/2 C6/2 E6/2 | F6/2 D6/2 A5/2 | C6/4 A5/2
               D6/2 Bb5/2 F5/2 | A5/2 G5/2 F5/2 | E5/2 G5/2 C6/2 | A5/4 -/2` },
    { chords: "Db Eb F F Db Eb C C", harm: "012321", bass: "r___5_", drum: ["1.3.3.", "1.3333"],
        tune: `F5/2 Ab5/2 Db6/2 | Bb5/4 G5/2 | A5/2 C6/2 F5/2 | A5/4 -/2
               Ab5/2 F5/2 Db5/2 | Eb5/2 G5/2 Bb5/2 | G5/2 E5/2 C5/2 | E5/2 G5/2 Bb5/2` }] });
const reliefLively = song({ tempo: 156, div: 3, bar: 12, bSectionRange: [48, 96], sections: [
    { chords: "F Bb C F", harm: "0.10.10.10.1", bass: "r..5..r..5..", drum: ["1.32.31.32.3", "1.32.31.2222"],
        tune: `C5/2 A4 C5/2 F5 A5/2 F5 C5/3 | D5/2 F5 Bb5/2 F5 D5/3 F5/3 | E5/2 G5 C6/2 G5 E5/2 G5 Bb5/3 | A5/2 G5 F5/3 -/6` },
    { chords: "Dm Bb Gm C", harm: "0.12.10.12.1", bass: "r..5..r..5..", drum: ["1.32.31.32.3", "1.32.312.222"],
        tune: `D5/2 F5 A5/2 D6 A5/3 F5/3 | Bb5/2 A5 Bb5/2 D6 F5/3 D5/3 | G5/2 Bb5 D6/2 Bb5 G5/2 F5 D5/3 | E5/2 G5 C6/3 Bb5/2 G5 E5/3` },
    { chords: "F Bb C F", harm: "0.10.10.10.1", bass: "r..5..r..5..", drum: ["1.32.31.32.3", "1.32.31..3.."],
        tune: `C6/2 A5 C6/2 F6 C6/2 A5 F5/3 | D6/2 Bb5 F5/2 Bb5 D6/3 Bb5/3 | C6/2 Bb5 G5/2 E5 C5/2 E5 G5/3 | F5/6 -/6` }] });

// ---- The camp trader: A C B A, walking and looking behind ---------------------
const campLow = song({ tempo: 84, sections: [
    { chords: "Am Am F E Am Dm E Am", harm: "......0.", bass: "r___5___", drum: ["1.......", "1.....3."],
        tune: `A4/3 C5 B4/2 A4/2 | E4/6 -/2 | F4/3 A4 G4/2 F4/2 | E4/6 -/2
               A4/3 C5 B4/2 A4/2 | D5/2 A4/2 F4/4 | G#4/2 B4/2 E4/4 | A4/6 -/2` },
    { chords: "Dm Am Bb E Dm Am E E", harm: "..0...1.", bass: "r___5___", drum: ["1...3...", "1......."],
        tune: `D5/4 F5/2 D5/2 | C5/4 A4/4 | Bb4/3 D5 F4/4 | G#4/6 -/2
               A4/2 D5/2 F5/4 | E5/2 C5/2 A4/4 | B4/3 A4 G#4/4 | E4/6 -/2` }] });
const campHigh = song({ tempo: 116, sections: [
    { chords: "Am F C G Am F E Am", harm: ".0.12.1.", bass: "r_5_o_5_", drum: ["1.332.3.", "1.332.22"],
        tune: `A5/3 C6 B5/2 A5/2 | F5/4 A5/2 C6/2 | G5/3 E5 C5/2 E5/2 | D5/6 -/2
               A5/3 C6 B5/2 A5/2 | C6/2 A5/2 F5/4 | E5/2 G#5/2 B5/2 D6/2 | C6/2 B5/2 A5/2 -/2` },
    { chords: "F G Em Am Dm G C E", harm: "0_1_2_1_", bass: "r_5_o_5_", drum: ["1.332.3.", "1.222.22"],
        tune: `C6/3 A5 F5/4 | D6/3 B5 G5/4 | B5/2 G5/2 E5/2 G5/2 | A5/6 -/2
               F5/3 A5 D6/4 | B5/2 D6/2 G5/4 | E5/2 G5/2 C6/4 | B5/2 G#5/2 E5/4` }] });
const campLively = song({ tempo: 154, sections: [
    { chords: "Am Am Dm E Am F E Am", harm: ".0.1.0.1", bass: "r.5.o.5.", drum: ["1.2.1.23", "1.2.1222"],
        tune: `A5 - C6 - B5 A5 E5/2 | A5 - C6 - E6 C6 A5/2 | F5 - A5 - D6 A5 F5/2 | E5 G#5 B5/2 E5/4
               A5 - C6 - B5 A5 E5/2 | F5 A5 C6/2 A5/2 F5/2 | G#5 A5 B5 D6 B5 G#5 E5/2 | A5/4 -/4` },
    { chords: "C G Am Em F C E E", harm: ".0.1.2.1", bass: "r.5.r.5.", drum: ["1.231.23", "12221222"],
        tune: `G5/2 E5 G5 C6/2 E6/2 | D6/2 B5 D6 G5/4 | C6/2 A5 C6 E6/2 C6/2 | B5 A5 G5 E5 B4/4
               A5/2 F5 A5 C6/2 A5/2 | G5 E5 C5 E5 G5/2 C6/2 | B5/2 G#5 B5 E5/2 G#5/2 | E6/2 D6/2 B5/2 G#5/2` }] });

export const SHOP_SONGS = {
    smithLow, smithFair, smithHigh, smithLively,
    goodsLow, goodsHigh, goodsLively,
    reliefLow, reliefFair, reliefHigh, reliefLively,
    campLow, campHigh, campLively,
};

// Who plays them (md-driver.js has the instruments).
export const SHOP_BANDS = {
    smithLow:     { lead: "reed", second: "low", harm: "anvil", bass: "low", drum: 0.45, level: 0.62 },
    smithFair:    { lead: "reed", second: "pluck", harm: "anvil", bass: "bass", drum: 0.55, level: 0.74 },
    smithHigh:    { lead: "lead", second: "organ", harm: "anvil", bass: "bass", drum: 0.65, level: 0.7 },
    smithLively:  { lead: "lead", second: "reed", harm: "anvil", bass: "bass", drum: 0.8, level: 0.64 },
    goodsLow:     { lead: "pluck", second: "pad", harm: "pluck", bass: "low", drum: 0.4, level: 0.6 },
    goodsHigh:    { lead: "pluck", second: "bell", harm: "stab", bass: "bass", drum: 0.55, level: 0.6 },
    goodsLively:  { lead: "lead", second: "pluck", harm: "stab", bass: "bass", drum: 0.75, level: 0.62 },
    reliefLow:    { lead: "pipe", second: "pad", harm: "box", bass: "low", drum: 0.3, level: 0.6 },
    reliefFair:   { lead: "pipe", second: "box", harm: "pluck", bass: "low", drum: 0.4, level: 0.6 },
    reliefHigh:   { lead: "box", second: "pipe", harm: "bell", bass: "low", drum: 0.45, level: 0.66 },
    reliefLively: { lead: "pipe", second: "pluck", harm: "pluck", bass: "bass", drum: 0.65, level: 0.62 },
    campLow:      { lead: "pluck", second: "low", harm: "pluck", bass: "low", drum: 0.4, level: 0.62 },
    campHigh:     { lead: "pluck", second: "reed", harm: "pluck", bass: "low", drum: 0.55, level: 0.62 },
    campLively:   { lead: "reed", second: "pluck", harm: "stab", bass: "bass", drum: 0.75, level: 0.62 },
};

// The song for a room in a mood: a trade nobody knows has the general store's,
// and a mood nobody knows is a plain day.
export function shopSong(room, air) {
    if (room === "inn") return "inn";
    if (room.startsWith("pub")) return "pub";
    const trade = ["smith", "relief", "camp"].includes(room) ? room : "goods";
    const mood = { low: "Low", high: "High", lively: "Lively" }[air] || "Fair";
    if (mood === "Fair" && trade === "goods") return "shop";
    if (mood === "Fair" && trade === "camp") return "camp";
    return trade + mood;
}
