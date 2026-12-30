// Songs for what is sealed below: each burden has one for walking its floor
// and one for fighting on it, both grown from the same few notes, and there
// are more fights than one for everywhere else.  All of it our own.
//
// A song is written as sections: chords, one to a bar; the harmony and the
// bass as patterns over them; the drums; and the tune, note by note.

const R = 0, S = -1;
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const pitch = (name) => {
    const m = /^([A-G])([#b]?)(\d?)$/.exec(name);
    if (!m) throw new Error("no such note: " + name);
    return PC[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + (m[3] ? 12 * (+m[3] + 1) : 0);
};

// "D4/4 F4/2 -/2": a note and how many steps it lasts; - is a rest.
export function tune(text) {
    const out = [];
    for (const word of text.trim().split(/[\s|]+/)) {
        const [name, n] = word.split("/");
        for (let i = 0; i < (+n || 1); i++) out.push(name === "-" ? R : i ? S : pitch(name));
    }
    return out;
}

// A chord's three notes, close together under the tune, and its first again
// an octave up; and its root for the bass.
export function chord(name) {
    const m = /^([A-G][#b]?)(m?)$/.exec(name);
    if (!m) throw new Error("no such chord: " + name);
    const root = (pitch(m[1]) + 12) % 12, third = m[2] ? 3 : 4;
    const near = [root, root + third, root + 7].map((n) => 55 + ((n - 55) % 12 + 12) % 12).sort((a, b) => a - b);
    return { root: 34 + ((root - 34) % 12 + 12) % 12, notes: [...near, near[0] + 12] };
}

const LOW = { r: 0, 5: 7, o: 12, b: 1 };
const row = (chords, pattern, note) => chords.flatMap((c) => [...pattern].map((p) =>
    p === "." ? R : p === "_" ? S : note(c, p)));

export function song({ tempo, div = 2, bar = 8, sections, ...rest }) {
    const out = { tempo, div, bar, loopStart: 0, lead: [], harm: [], bass: [], drum: [], ...rest };
    for (const s of sections) {
        const chords = s.chords.split(" ").map(chord), n = chords.length * bar;
        const drum = [].concat(s.drum);
        out.lead.push(...tune(s.tune));
        out.harm.push(...row(chords, s.harm, (c, p) => c.notes[+p]));
        out.bass.push(...row(chords, s.bass, (c, p) => c.root + LOW[p]));
        // The last bar of a section may have a fill of its own.
        for (let i = 0; i < chords.length; i++)
            out.drum.push(...[...(i === chords.length - 1 && drum[1] || drum[0])].map((d) => d === "." ? 0 : +d));
        if (out.lead.length !== out.harm.length || out.bass.length !== out.harm.length
            || out.drum.length !== out.harm.length || out.harm.length % bar || !n)
            throw new Error(`a section of ${out.lead.length} steps of tune, ${out.harm.length} of harmony, `
                + `${out.bass.length} of bass and ${out.drum.length} of drums`);
    }
    return out;
}

// ---- The Rust Choir: iron that sang, D-F-E-C sharp ----------------------------
const choirA = { chords: "Dm Gm A Dm Bb Gm A A", harm: "0_1_2_1_", bass: "r___5___", drum: ["1.......", "1...5..."],
    tune: `D4/4 F4/4 | G4/3 A4/1 Bb4/4 | A4/4 G4/2 E4/2 | D4/2 F4/4 -/2
           D5/4 C5/2 Bb4/2 | Bb4/3 A4/1 G4/4 | E4/4 C#5/4 | A4/6 -/2` };
const rustField = song({ tempo: 84, sections: [choirA,
    { chords: "F C Gm Dm Bb Eb A A", harm: "0_2_1_2_", bass: "r___5_r_", drum: ["1..3..5.", "1..3.55."],
        tune: `A4/4 C5/4 | G4/4 C5/2 E5/2 | D5/6 Bb4/2 | A4/6 -/2
               Bb4/4 D5/4 | Eb5/6 D5/2 | C#5/4 E5/4 | A4/6 -/2` },
    { chords: "Dm Bb Gm A Dm Eb A Dm", harm: "01210121", bass: "r___o___", drum: ["1...5...", "1......."],
        tune: `D5/4 F5/4 | D5/4 Bb4/4 | G4/2 Bb4/2 D5/4 | C#5/6 A4/2
               F4/4 D4/4 | G4/4 Bb4/2 G4/2 | E4/4 C#4/4 | D4/6 -/2` }] });
const rustBattle = song({ tempo: 152, sections: [
    { chords: "Dm Dm Bb A Dm Gm A Dm", harm: "0.1.2.1.", bass: "rrorrror", drum: ["13511353", "15515515"],
        tune: `D5/2 F5/2 E5/1 D5/1 C#5/2 | D5/3 A4/1 D5/2 F5/2 | D5/2 Bb4/2 F5/2 D5/2 | E5/3 C#5/1 A4/4
               D5/2 F5/2 A5/2 F5/2 | G5/3 F5/1 D5/2 Bb4/2 | A4/1 C#5/1 E5/1 G5/1 F5/2 E5/2 | D5/6 -/2` },
    { chords: "F C Gm Dm Bb F Eb A", harm: "0_2_1_2_", bass: "r.rr5.rr", drum: ["1.531.53", "15151555"],
        tune: `A5/4 G5/2 F5/2 | E5/4 C5/2 G5/2 | Bb5/4 A5/2 G5/2 | A5/6 F5/2
               D5/2 F5/2 Bb5/4 | A5/4 F5/2 C5/2 | G5/4 Eb5/2 Bb4/2 | A4/2 C#5/2 E5/2 G5/2` },
    { chords: "Dm A Dm Gm Bb A Dm A", harm: "0...2...", bass: "rrorrror", drum: ["1.5.1.55", "15551555"],
        tune: `D4 D4 F4 D4 A4 D4 F4 D4 | C#4 E4 A4 E4 C#5 A4 E4 A4 | D5 A4 F4 A4 D5 F5 E5 D5 | Bb4 G4 D4 G4 Bb4 D5 C5 Bb4
               D5/2 F5 D5 Bb4/2 D5/2 | C#5/2 E5 C#5 A4/2 C#5/2 | F5/2 E5/2 D5/2 A4/2 | E5/4 C#5/4` }] });

// ---- The Pale Brood: a cradle song, three to the bar, and what it wakes ----------
const cradle = { chords: "Bm Em F# Bm G Em F# F#", harm: "..1_2_", bass: "r_____", drum: "......",
    tune: `F#5/2 D5/2 B4/2 | G5/4 E5/2 | E5/2 C#5/2 A#4/2 | B4/4 -/2
           D5/2 B4/2 G4/2 | E5/3 D5/1 B4/2 | C#5/2 C5/2 C#5/2 | A#4/4 -/2` };
const broodField = song({ tempo: 96, bar: 6, bSectionRange: [48, 96], sections: [cradle,
    { chords: "D A G D Em C F# F#", harm: "0_1_2_", bass: "r___5_", drum: ["11....", "11...3"],
        tune: `A5/4 F#5/2 | E5/4 C#5/2 | B4/2 D5/2 G5/2 | F#5/4 -/2
               G5/2 F#5/2 E5/2 | G5/4 E5/2 | F#5/2 F5/2 F#5/2 | C#5/4 -/2` },
    { ...cradle, harm: "012321", drum: "11...." },
    { chords: "Bm C Bm C Em Bm F# Bm", harm: "..1_2_", bass: "r_____", drum: ["3..3..", "11...."],
        tune: `B4/2 D5/2 F#5/2 | G5/4 E5/2 | F#5/2 D5/2 B4/2 | C5/4 -/2
               E5/2 G5/2 B5/2 | F#5/2 D5/2 B4/2 | A#4/2 C#5/2 E5/2 | B4/4 -/2` }] });
const broodBattle = song({ tempo: 160, div: 3, bar: 12, bSectionRange: [96, 192], sections: [
    { chords: "F#m F#m D C# F#m Bm C# F#m", harm: "0.12.10.12.1", bass: "r..5..r..o..", drum: ["1.35.31.35.3", "1.55.51.5555"],
        tune: `F#5/3 A5/3 G#5/3 F#5/3 | C#5 D5 C#5 F#5/3 C#5 D5 C#5 A4/3 | D5/3 F#5/3 A5/3 F#5/3 | F5/3 G#5/3 C#5/6
               F#5/2 G#5 A5/2 G#5 F#5/3 C#5/3 | B4/2 C#5 D5/2 C#5 B4/3 D5/3 | C#5 D5 C#5 B4 C#5 B4 G#4/3 F5/3 | F#5/9 -/3` },
    { chords: "Bm F#m D A D G C# C#", harm: "0_____2_____", bass: "r..r..5..5..", drum: ["1..5..1.35..", "1..5..5.5555"],
        tune: `D5/6 F#5/6 | C#5/6 A4/6 | F#5/3 E5/3 D5/3 F#5/3 | E5/9 C#5/3
               D5/3 F#5/3 B5/6 | B5/3 A5/3 G5/6 | G#5/6 F5/6 | C#5/3 F5/3 G#5/3 B5/3` },
    { chords: "F#m G F#m G D Bm C# C#", harm: "0.....1.....", bass: "r.rr.rr.rr.r", drum: ["1.33.31.33.3", "1.55.51.5555"],
        tune: `F#4 A4 C#5 F#5 C#5 A4 F#4 A4 C#5 F#5 C#5 A4 | G4 B4 D5 G5 D5 B4 G4 B4 D5 G5 D5 B4
               F#4 A4 C#5 F#5 C#5 A4 C#5 F#5 A5 F#5 C#5 A4 | G4 B4 D5 G5 D5 B4 D5 G5 B5 G5 D5 B4
               A5/3 F#5/3 D5/3 F#5/3 | B5/3 F#5/3 D5/3 B4/3 | C#5/3 F5/3 G#5/3 F5/3 | C#5 D5 E5 F5 G#5 A5 B5/3 G#5/3` }] });

// ---- The Drowned Saint: a boat song in F minor, and the pull under it ------------
const saintField = song({ tempo: 62, div: 3, bar: 12, bSectionRange: [96, 192], sections: [
    { chords: "Fm Db Ab C Fm Bbm C Fm", harm: "0.1.2.3.2.1.", bass: "r_____5_____", drum: "............",
        tune: `C5/6 Ab4/3 F4/3 | F5/6 Db5/6 | Eb5/6 C5/3 Ab4/3 | G4/9 -/3
               Ab4/3 C5/3 F5/6 | Db5/6 Bb4/3 F4/3 | E4/3 G4/3 C5/3 Bb4/3 | Ab4/9 -/3` },
    { chords: "Db Ab Bbm F Db Eb C C", harm: "0.2.1.3.1.2.", bass: "r_____r_____", drum: ["1.....3.....", "1..........."],
        tune: `Ab5/6 F5/6 | Eb5/6 C5/6 | Db5/6 Bb4/6 | C5/9 -/3
               F5/6 Ab5/3 F5/3 | G5/6 Eb5/3 Bb4/3 | C5/6 E5/3 G5/3 | C5/9 -/3` }] });
const saintBattle = song({ tempo: 150, div: 3, bar: 12, bSectionRange: [96, 192], sections: [
    { chords: "Fm Fm Db C Fm Bbm C Fm", harm: "0.1.2.0.1.2.", bass: "r..o..5..o..", drum: ["1..3.35..3.3", "1..5.55..555"],
        tune: `C5/3 F5/3 Ab5/3 G5/3 | F5/6 C5/6 | Db5/3 F5/3 Ab5/6 | G5/6 E5/6
               F5/2 G5 Ab5/3 C6/3 Ab5/3 | Bb5/6 F5/3 Db5/3 | E5/2 F5 G5/3 Bb5/3 G5/3 | F5/9 -/3` },
    { chords: "Ab Eb Fm Db Ab Eb Gb C", harm: "0_____1_____", bass: "r..5..o..5..", drum: ["1.....5.....", "1..5..5.5.55"],
        tune: `Ab5/6 C6/6 | Bb5/6 G5/6 | Ab5/3 G5/3 F5/3 C5/3 | Db5/9 F5/3
               Eb5/3 Ab5/3 C6/6 | Bb5/3 G5/3 Eb5/6 | Gb5/6 Bb5/3 Gb5/3 | G5/6 E5/3 C5/3` },
    { chords: "Fm C Fm Db Bbm Fm C C", harm: "0.....2.....", bass: "r.rr.ro.or.r", drum: ["1.31.35.31.3", "1.55.51.5555"],
        tune: `F4/2 Ab4 C5/2 Ab4 F5/2 C5 Ab4/2 C5 | E4/2 G4 C5/2 G4 E5/2 C5 G4/2 C5
               F5/2 C5 Ab4/2 C5 F5/2 Ab5 G5/2 F5 | Db5/3 F5/3 Ab5/3 F5/3
               Db5/6 Bb4/6 | C5/6 Ab4/6 | E5/3 G5/3 Bb5/3 G5/3 | C5/3 E5/3 G5/3 Bb5/3` }] });

// ---- The Ash Parliament: a sly walking dance, one side answering the other --------
const ashField = song({ tempo: 112, bSectionRange: [64, 128], sections: [
    { chords: "Cm Cm Fm G Ab Fm G Cm", harm: ".0.1.2.1", bass: "r..5o.5.", drum: ["1..32.3.", "1..32.22"],
        tune: `C4 Eb4 G4/4 -/2 | Eb5 D5 C5/4 -/2 | F4 Ab4 C5/4 -/2 | D5 C5 B4/4 -/2
               Eb5/3 C5 Ab4/4 | F4/2 Ab4/2 C5/2 Ab4/2 | G4/2 B4/2 D5/2 F5/2 | Eb5/2 D5/2 C5/2 -/2` },
    { chords: "Eb Bb Fm Cm Ab Db G G", harm: "0__1__2_", bass: "r__5__o_", drum: ["1..1..3.", "1..1..22"],
        tune: `G5/3 F5 Eb5/4 | D5/3 F5 Bb4/4 | C5/3 Ab4 F4/4 | G4/6 -/2
               C5/2 Eb5/2 Ab5/4 | F5/3 Eb5 Db5/4 | D5 B4 G4/2 D5 B4 G4/2 | F5/2 D5/2 B4/4` },
    { chords: "Cm Db Cm G Fm Cm G Cm", harm: ".0.1.2.1", bass: "r..5o.5.", drum: ["1..32.3.", "2.2.2..."],
        tune: `C5 - C5 - Eb5/2 G5/2 | F5/3 Db5 Ab4/4 | G4 - G4 - C5/2 Eb5/2 | D5/3 B4 G4/4
               Ab5/2 F5/2 C5/2 Ab4/2 | G5/2 Eb5/2 C5/2 G4/2 | B4/2 D5/2 F5/2 D5/2 | C5/4 -/4` }] });
const ashBattle = song({ tempo: 144, bSectionRange: [64, 128], sections: [
    { chords: "Cm Cm Ab G Cm Fm G Cm", harm: "0.012.01", bass: "rr.ro.5.", drum: ["1.531153", "12221222"],
        tune: `C5 Eb5 G5/4 -/2 | C5 Eb5 Ab5/2 G5/2 Eb5/2 | C5/3 Eb5 Ab5/4 | G5/2 F5 D5 B4/4
               G5/3 Ab5 G5/2 Eb5/2 | F5/3 G5 F5/2 C5/2 | D5 Eb5 F5 G5 Ab5/2 B4/2 | C5/6 -/2` },
    { chords: "Ab Bb Eb Cm Fm Db G G", harm: "0_2_1_2_", bass: "r.r.5.o.", drum: ["1.3.5.31", "15.515.5"],
        tune: `C6/4 Ab5/4 | Bb5/3 Ab5 F5/4 | G5/2 Bb5/2 Eb5/4 | G5/6 -/2
               Ab5/2 F5/2 C5/2 F5/2 | F5/2 Db5/2 Ab4/4 | G4 B4 D5 F5 G5/2 F5/2 | D5/4 B4/4` },
    { chords: "Cm G Cm Db Ab Fm G G", harm: "..0...2.", bass: "rrr.r.5.", drum: ["122.1.5.", "12221555"],
        tune: `C4 C4 C5/2 Bb4 - G4/2 | D4 D4 D5/2 C5 - B4/2 | Eb5 Eb5 G5/2 F5 - Eb5/2 | Db5 Db5 F5/2 Ab5/4
               C6/2 Ab5/2 Eb5/2 C5/2 | Ab5/2 F5/2 C5/2 Ab4/2 | B4/2 D5/2 G5/2 F5/2 | G5 F5 D5 B4 G4/4` }] });

// ---- The Hollow Engine: seven to the bar, turning over, then at full speed --------
const engineField = song({ tempo: 108, bar: 7, bSectionRange: [56, 112], sections: [
    { chords: "Em Em F Em Em G F# B", harm: "0.12.1.", bass: "r...r..", drum: ["1..3.3.", "1..3.23"],
        tune: `E4/7 | B4/4 A#4/3 | A4/4 C5/3 | B4/5 -/2 | E5/4 D5/3 | B4/4 G4/3 | A#4/4 C#5/3 | B4/5 -/2` },
    { chords: "C D Em Em Am F B B", harm: "0.1.2.1", bass: "r_._5__", drum: ["1...2..", "1.1.2.3"],
        tune: `G5/4 E5/3 | F#5/4 D5/3 | E5/3 B4/4 | G4/5 -/2 | C5/4 E5/3 | F5/4 A4/3 | B4/2 D#5/2 F#5/3 | B4/5 -/2` },
    { chords: "Em Bb Em Bb C Am F# B", harm: "0.12.1.", bass: "r.r.r5.", drum: ["1.3.2.3", "1.2.222"],
        tune: `E5/2 B4/2 G4/3 | F5/2 D5/2 Bb4/3 | E5/2 G5/2 B4/3 | Bb4/5 -/2
               E5/4 C5/3 | A4/4 C5/3 | C#5/2 A#4/2 F#4/3 | D#5/5 -/2` }] });
const wheels = { chords: "Em Em C B Em G F# B", harm: "0.1.2.1", bass: "rorr5or", drum: ["1.3513.", "1515155"],
    tune: `E5/2 G5/2 B5/3 | A5/2 G5/2 F#5/3 | E5/2 G5/2 C5/3 | D#5/2 F#5/2 B4/3
           E5 F#5 G5/2 E5/3 | D5 E5 G5/2 B5/3 | A#5/2 F#5/2 C#5/3 | B4/2 D#5/2 F#5/3` };
const engineBattle = song({ tempo: 162, bar: 7, bSectionRange: [56, 112], sections: [wheels,
    { chords: "C D Em Em Am C F# B", harm: "0___2__", bass: "r.r.5.5", drum: ["1.1.5.3", "1.1.555"],
        tune: `G5/4 C6/3 | A5/4 F#5/3 | B5/2 G5/2 E5/3 | B4/2 E5/2 G5/3 | A5/4 E5/3 | G5/4 E5/3 | C#5/2 F#5/2 A#5/3 | B5/5 A5/2` },
    wheels,
    { chords: "Em Bb Em Bb C D B B", harm: "0...1..", bass: "rrrrrrr", drum: ["1313533", "1515555"],
        tune: `E4 E4 G4 E4 B4 G4 E4 | F4 F4 Bb4 F4 D5 Bb4 F4 | G4 G4 B4 G4 E5 B4 G4 | Bb4 Bb4 D5 Bb4 F5 D5 Bb4
               E5/2 G5/2 C6/3 | F#5/2 A5/2 D6/3 | D#5/2 F#5/2 B5/3 | A5/2 F#5/2 D#5/3` }] });

// ---- The Unlit Flock: calls in the dark, and then the wings --------------------
const flockField = song({ tempo: 72, bSectionRange: [64, 128], sections: [
    { chords: "Am Am Dm Am F Dm E E", harm: "0___2___", bass: "r_______", drum: "........",
        tune: `E5 F5 E5/6 | C5/4 A4/4 | D5 E5 D5/4 F4/2 | A4/6 -/2
               A5 G5 F5/4 C5/2 | D5/4 F5/2 D5/2 | B4 C5 B4/6 | G#4/6 -/2` },
    { chords: "F G Am C Dm Bb E E", harm: "0_1_2_1_", bass: "r___5___", drum: ["3.....3.", "3......."],
        tune: `A4/2 C5/2 F5/4 | G5 F5 D5/4 B4/2 | C5/4 E5/4 | G5/6 -/2
               F5 E5 D5/6 | F5/4 Bb4/4 | E5 F5 E5/4 B4/2 | G#4/6 -/2` },
    { chords: "Am Dm E Am", harm: "0___2___", bass: "r_______", drum: "........",
        tune: `C5 D5 C5/6 | D5 E5 D5/4 F5/2 | E5/4 B4/2 G#4/2 | A4/6 -/2` }] });
const flockBattle = song({ tempo: 174, bSectionRange: [64, 128], sections: [
    { chords: "Am Am F E Am Dm E Am", harm: "0.2.1.2.", bass: "rrrorrro", drum: ["13531353", "13535555"],
        tune: `A4 B4 C5 D5 E5/2 A5/2 | G#5 A5 G#5 A5 E5/4 | F5 G5 A5 F5 C5/2 F5/2 | E5 F5 E5 D5 B4/2 G#4/2
               A5 G5 F5 E5 C5/2 E5/2 | F5 E5 D5 F5 A5/2 D5/2 | B4 C5 D5 E5 F5 G#5 B5/2 | A5/6 -/2` },
    { chords: "F G C Am Dm F E E", harm: "0_1_2_3_", bass: "r.o.r.o.", drum: ["1.3.5.3.", "1.5.5555"],
        tune: `C6/3 A5 F5/4 | B5/3 G5 D5/4 | G5/2 E5/2 C5/2 G5/2 | A5/6 E5/2
               F5/3 A5 D5/4 | A5/2 G5/2 F5/2 C5/2 | B5/3 G#5 E5/4 | G#5/2 B5/2 D6/2 B5/2` },
    { chords: "Am Bb Am Bb F Dm E E", harm: "0...2...", bass: "rrrrrrrr", drum: ["13331333", "15551555"],
        tune: `A5 E5 C5 E5 A5 E5 C5 E5 | Bb5 F5 D5 F5 Bb5 F5 D5 F5 | C6 A5 E5 A5 C6 A5 E5 A5 | Bb5 F5 D5 F5 Bb5/2 F5/2
               A5/2 F5/2 C5/4 | A5/2 F5/2 D5/4 | E5 G#5 B5 G#5 E5 D5 B4 D5 | E5/4 G#4/4` }] });

// ---- More fights for anywhere ----------------------------------------------------
// Steel Between Us: G minor at a gallop.
const battleSteel = song({ tempo: 156, bSectionRange: [64, 128], sections: [
    { chords: "Gm F Eb D Gm Cm D Gm", harm: "0.12.121", bass: "r.rrr.rr", drum: ["1.115.11", "1.515555"],
        tune: `G5/3 F5 D5/4 | C5/3 D5 F5/4 | G5/2 Eb5/2 Bb4/2 Eb5/2 | D5/4 F#5/4
               G5/3 A5 Bb5/4 | C6/3 Bb5 G5/2 Eb5/2 | A5/2 F#5/2 D5/2 F#5/2 | G5/6 -/2` },
    { chords: "Eb F Bb Gm Cm Eb D D", harm: "0_1_2_1_", bass: "r.r.o.5.", drum: ["1.3.5.33", "1.5.5.55"],
        tune: `Bb5/4 G5/4 | A5/3 C6 F5/4 | D5/2 F5/2 Bb5/4 | G5/6 D5/2
               Eb5/2 G5/2 C6/4 | Bb5/3 G5 Eb5/4 | F#5/4 A5/4 | D5/2 F#5/2 A5/2 C6/2` },
    { chords: "Gm Ab Gm Ab Cm Gm D D", harm: "0...1.2.", bass: "r.rrr.rr", drum: ["1.115.11", "15155555"],
        tune: `D5 G5 D5 Bb4 G4/2 Bb4/2 | Eb5 Ab5 Eb5 C5 Ab4/2 C5/2 | D5 G5 Bb5 G5 D5/2 G5/2 | Ab5/3 G5 Eb5/4
               G5/2 Eb5/2 C5/2 Eb5/2 | D5/2 Bb4/2 G4/2 Bb4/2 | A4/2 D5/2 F#5/2 A5/2 | F#5/4 D5/4` }] });
// Cornered: E minor, the beat leaning three, three and two.
const battleCornered = song({ tempo: 168, bSectionRange: [64, 128], sections: [
    { chords: "Em C Am B Em G Am B", harm: "0..1..2.", bass: "r..r..r5", drum: ["1.31.35.", "1.51.555"],
        tune: `B4/3 E5/3 G5/2 | G5/3 E5/3 C5/2 | C5/3 E5/3 A5/2 | F#5/3 D#5/3 B4/2
               E5/3 G5/3 B5/2 | D6/3 B5/3 G5/2 | C6/3 A5/3 E5/2 | D#5/3 F#5/3 B5/2` },
    { chords: "G D Em C Am F B B", harm: "0_1_2_1_", bass: "r.5.o.5.", drum: ["1.3.5.3.", "1.3.5555"],
        tune: `B5/4 A5/2 G5/2 | A5/4 F#5/4 | G5/2 F#5/2 E5/2 B4/2 | C5/4 E5/4
               A5/4 C6/4 | A5/3 F5/3 C5/2 | B5/2 A5/2 F#5/2 D#5/2 | B4/4 D#5/2 F#5/2` },
    { chords: "Em Em F F Am G F# B", harm: "0.01.01.", bass: "r.rr.rr.", drum: ["1.51.51.", "15515555"],
        tune: `E5 - E5 G5 - E5 B5/2 | E5 - E5 G5 - E5 D5/2 | F5 - F5 A5 - F5 C6/2 | F5 - F5 A5 - F5 C5/2
               E5/3 C5/3 A4/2 | D5/3 B4/3 G4/2 | C#5/3 A#4/3 F#5/2 | D#5/3 F#5/3 A5/2` }] });
// Ambush on the Ashland Road: under open sky, and bright with it.
const battleTrail = song({ tempo: 158, bSectionRange: [64, 128], sections: [
    { chords: "Am G F E Am Dm E Am", harm: "012.012.", bass: "r5r5r5r5", drum: ["1.3.2.31", "1.222.22"],
        tune: `A4/2 C5 B4 A4/2 E5/2 | D5/2 B4 C5 D5/2 G5/2 | A5/3 G5 F5/2 C5/2 | E5/2 D5/2 B4/2 G#4/2
               A5/3 B5 C6/2 A5/2 | F5/3 G5 A5/2 D5/2 | B5/2 G#5/2 E5/2 D5/2 | C5/2 B4/2 A4/2 -/2` },
    { chords: "C G F C Dm F E E", harm: "0_1_2_3_", bass: "r.5.o.5.", drum: ["1..32.3.", "1.2.2222"],
        tune: `G5/3 E5 C5/2 G5/2 | B5/3 A5 G5/4 | A5/2 C6/2 A5/2 F5/2 | G5/6 E5/2
               F5/2 A5/2 D6/4 | C6/3 A5 F5/4 | E5/2 G#5/2 B5/4 | B5/2 G#5/2 E5/2 D5/2` },
    { chords: "Am F G Am F C E E", harm: "0.1.2.1.", bass: "rrorrror", drum: ["1.312.31", "12221222"],
        tune: `C5 B4 A4 B4 C5 D5 E5/2 | F5 E5 C5 E5 F5 G5 A5/2 | B5 A5 G5 D5 G5 A5 B5/2 | C6/3 B5 A5/4
               A5/2 F5/2 C5/2 F5/2 | G5/2 E5/2 C5/2 E5/2 | B4/2 E5/2 G#5/2 B5/2 | E5/4 G#5/4` }] });
// Last Candle: the other song for a fight going badly.
const battleLosing2 = song({ tempo: 138, sections: [
    { chords: "Gm Ab Gm D Cm Ab D D", harm: "0___1___", bass: "r.rb_.r.", drum: ["11....3.", "11..5.5."],
        tune: `D5/4 Eb5/2 D5/2 | C5/4 Ab4/4 | Bb4/2 C5/2 D5/2 Bb4/2 | A4/6 -/2
               G5/4 Eb5/4 | Eb5/2 C5/2 Ab4/4 | F#4/2 A4/2 C5/2 Eb5/2 | D5/6 -/2` },
    { chords: "Eb Cm Ab D Gm Ab D D", harm: "0_1_2_1_", bass: "r.r.r.r.", drum: ["11.35.3.", "11515555"],
        tune: `G5/4 Bb5/4 | G5/2 Eb5/2 C5/4 | Ab5/4 Eb5/2 C5/2 | D5/4 F#5/4
               Bb5/4 G5/4 | Ab5/4 C5/4 | D5/2 Eb5/2 F#5/2 A5/2 | C6/4 A5/2 F#5/2` }] });
// The Line Holds: the other for one going well.
const battleWinning2 = song({ tempo: 160, sections: [
    { chords: "D A Bm G D G A A", harm: "0_1_2_1_", bass: "rorororo", drum: ["13531153", "15515515"],
        tune: `F#5/3 G5 A5/4 | E5/3 F#5 C#5/4 | D5/2 F#5/2 B5/4 | B5/2 A5/2 G5/2 D5/2
               F#5/2 A5/2 D6/4 | B5/3 A5 G5/4 | A5/2 E5/2 C#5/2 E5/2 | A5/6 -/2` },
    { chords: "Bm F#m G D Em G A A", harm: "012.012.", bass: "r.rr5.rr", drum: ["1.531.53", "15515515"],
        tune: `B5/4 D6/4 | C#6/2 A5/2 F#5/4 | G5/2 B5/2 D6/2 B5/2 | A5/6 F#5/2
               G5/2 F#5/2 E5/2 B4/2 | D5/2 G5/2 B5/4 | C#6/3 B5 A5/4 | E5/2 A5/2 C#6/2 E6/2` }] });

export const SONGS = {
    rustField, rustBattle, broodField, broodBattle, saintField, saintBattle,
    ashField, ashBattle, engineField, engineBattle, flockField, flockBattle,
    battleSteel, battleCornered, battleTrail, battleLosing2, battleWinning2,
};

// Who plays them (md-driver.js has the instruments).
export const SONG_BANDS = {
    rustField:      { lead: "organ", second: "choir", harm: "anvil", bass: "low", drum: 0.55, level: 0.62 },
    rustBattle:     { lead: "organ", second: "lead", harm: "anvil", bass: "bass", drum: 1, level: 0.8 },
    broodField:     { lead: "box", second: "choir", harm: "box", bass: "low", drum: 0.5, level: 0.62 },
    broodBattle:    { lead: "reed", second: "lead", harm: "box", bass: "bass", drum: 1, level: 0.9 },
    saintField:     { lead: "pipe", second: "choir", harm: "box", bass: "low", drum: 0.4, level: 0.6 },
    saintBattle:    { lead: "lead", second: "choir", harm: "bell", bass: "bass", drum: 1, level: 0.9 },
    ashField:       { lead: "reed", second: "pluck", harm: "pluck", bass: "low", drum: 0.5, level: 0.65 },
    ashBattle:      { lead: "reed", second: "lead", harm: "stab", bass: "bass", drum: 1, level: 0.86 },
    engineField:    { lead: "bell", second: "anvil", harm: "pluck", bass: "bass", drum: 0.6, level: 0.92 },
    engineBattle:   { lead: "lead", second: "anvil", harm: "anvil", bass: "bass", drum: 1, level: 0.75 },
    flockField:     { lead: "pipe", second: "reed", harm: "choir", bass: "low", drum: 0.4, level: 0.6 },
    flockBattle:    { lead: "pluck", second: "lead", harm: "stab", bass: "bass", drum: 1, level: 0.75 },
    battleSteel:    { lead: "lead", second: "organ", harm: "stab", bass: "bass", drum: 1, level: 0.75 },
    battleCornered: { lead: "reed", second: "lead", harm: "stab", bass: "bass", drum: 1, level: 0.86 },
    battleTrail:    { lead: "lead", second: "pipe", harm: "pluck", bass: "bass", drum: 0.9, level: 0.75 },
    battleLosing2:  { lead: "organ", second: "choir", harm: "bell", bass: "bass", drum: 1, level: 0.9 },
    battleWinning2: { lead: "lead", second: "lead", harm: "pluck", bass: "bass", drum: 1, level: 0.75 },
};

const OF_BURDEN = { "rust-choir": "rust", "pale-brood": "brood", "drowned-saint": "saint",
    "ash-parliament": "ash", "hollow-engine": "engine", "unlit-flock": "flock" };

// Where each burden's songs belong: iron sings in the iron vault, the saint
// lies under water, the engine turns in the works, the brood is in its pens,
// and the flock and the parliament keep the old stone.
const AT_HOME = { dungeon: ["unlit-flock"], cistern: ["drowned-saint"],
    vault: ["rust-choir", "ash-parliament"], works: ["hollow-engine"], pens: ["pale-brood"] };
const FLOORS = { dungeon: "dungeon", cistern: "cistern", vault: "vault", works: "works", pens: "broodField" };
export const isFloor = (place) => Object.hasOwn(FLOORS, place);

// The one song of a floor, for as long as the party is on it: its burden's
// where that is at home there, or the floor's own.  No two floors share one.
export function fieldSong(place, burden) {
    return AT_HOME[place]?.includes(burden) ? OF_BURDEN[burden] + "Field" : FLOORS[place];
}

// The songs of a fight at a place, one for each way it can stand.  The even
// one goes with the song it breaks into, and the others are in its key or a
// near one, so none comes in as a stranger.
const FIGHTS = {
    //           even            the odds against       nearly lost       nearly won
    dungeon: ["battle",       "battleSteel",    "battleLosing",  "battleWinning"],      // C minor
    cistern: ["saintBattle",  "battleSteel",    "battleLosing",  "battleWinning"],      // F minor
    vault:   ["battleSteel",  "battleCornered", "battleLosing2", "battleWinning"],      // G minor
    works:   ["engineBattle", "battleCornered", "battleLosing2", "battleWinning2"],     // E minor
    pens:    ["broodBattle",  "battleCornered", "battleLosing2", "battleWinning2"],     // F sharp minor
    trail:   ["battleTrail",  "battleCornered", "battleLosing2", "battleWinning2"],     // A minor
    "unlit-flock":    ["flockBattle", "battleCornered", "battleLosing2", "battleWinning2"],     // A minor
    "rust-choir":     ["rustBattle",  "battleSteel",    "battleLosing2", "battleWinning2"],     // D minor
    "ash-parliament": ["ashBattle",   "battleSteel",    "battleLosing",  "battleWinning"],      // C minor
};
export function fightSongs(place, burden) {
    const [battle, battleHard, battleLosing, battleWinning] =
        FIGHTS[AT_HOME[place]?.includes(burden) && FIGHTS[burden] ? burden : place] || FIGHTS.dungeon;
    return { battle, battleHard, battleLosing, battleWinning };
}

// Where the music is: which song, which step of it, and what follows.  The
// chips and the plain voices each keep one.  A song that is kept is taken up
// again at the bar it was left in, when a fight or a shop has broken into it.
export class SongOrder {
    constructor(tracks) {
        this.tracks = tracks;
        this.places = new Map();
        this.song = null;
        this.step = 0;
        this.keep = false;
        this.next = null;
    }

    leave() {
        if (this.song && this.keep) this.places.set(this.song, this.step);
        this.song = this.next = null;
        this.keep = false;
    }

    play(name, keep = false) {
        this.leave();
        this.song = name;
        this.keep = keep;
        const was = keep && this.places.get(name) || 0;
        this.step = was - was % this.bar();
    }

    // Another song, from the next bar line.
    then(name) { this.next = name === this.song ? null : name; }

    bar() {
        const tr = this.tracks[this.song];
        return tr.bar || 4 * (tr.div || 2);
    }

    // The step to play now; the one after it is ready when this returns.
    advance() {
        let tr = this.tracks[this.song];
        const from = tr.loopStart || 0;
        if (this.next && (this.step - (this.step >= from ? from : 0)) % this.bar() === 0) {
            this.song = this.next;
            this.next = null;
            tr = this.tracks[this.song];
            this.step = tr.loopStart || 0;
        } else if (this.step >= tr.lead.length) this.step = from;
        return this.step++;
    }
}
