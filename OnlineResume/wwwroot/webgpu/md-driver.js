// Plays the game's songs (nes-bgm.js) on the Mega Drive's chips (md-chip.js)
// the way a sound driver did: it writes registers, and all that is heard comes
// from the chips.  No audio API: md-worklet.js runs it on the audio thread and
// the tests run it bare.
//
// Voices: 1 lead, 2 its detuned double, 3 harmony, 4 bass, 5 the lead's echo,
// 6 drums as 8-bit samples; the noise channel plays the hats and the squares
// glint over the harmony.

import { Ym2612, Sn76489, CHIP_RATE, MASTER } from "./md-chip.js?v=1";
import { SONG_BANDS, SongOrder } from "./burden-songs.js?v=2";
import { SHOP_BANDS } from "./shop-songs.js?v=1";

// An instrument: how the operators are wired (alg), how hard the first feeds
// itself (fb), and each operator's detune, multiple, level, attack, first
// decay, level held at, second decay and release.  Our own.
const op = (dt, mul, tl, ar, d1, sl, d2, rr, ks = 1) => ({ dt, mul, tl, ar, d1, sl, d2, rr, ks });
export const INSTRUMENTS = {
    // Two brassy pairs pulled apart, for a tune that must cut through.
    lead: { alg: 4, fb: 5, ops: [
        op(3, 1, 27, 31, 9, 2, 2, 7), op(3, 1, 0, 31, 6, 1, 1, 9),
        op(7, 2, 34, 31, 8, 3, 2, 7), op(7, 1, 4, 31, 6, 1, 1, 9)] },
    // A slap that closes into a round low note.
    bass: { alg: 0, fb: 5, ops: [
        op(0, 5, 38, 31, 17, 11, 6, 9), op(0, 1, 30, 31, 14, 5, 4, 9),
        op(0, 1, 20, 31, 11, 3, 3, 9), op(0, 1, 0, 31, 5, 1, 3, 10)] },
    // Struck metal, seven against two.
    bell: { alg: 4, fb: 2, ops: [
        op(1, 7, 36, 31, 12, 6, 6, 5), op(1, 2, 6, 31, 10, 3, 8, 6),
        op(5, 3, 40, 31, 10, 5, 6, 5), op(5, 1, 0, 31, 9, 2, 7, 6)] },
    // A short bright chord-stab.
    stab: { alg: 5, fb: 4, ops: [
        op(0, 1, 24, 31, 13, 5, 5, 8), op(3, 1, 2, 31, 11, 3, 6, 9),
        op(0, 2, 10, 31, 12, 4, 7, 9), op(7, 1, 2, 31, 11, 3, 6, 9)] },
    // A plucked string, quill and body.
    pluck: { alg: 4, fb: 4, ops: [
        op(3, 3, 32, 31, 14, 6, 6, 7), op(3, 1, 0, 31, 10, 3, 7, 8),
        op(7, 6, 42, 31, 16, 8, 6, 7), op(7, 2, 9, 31, 12, 4, 8, 8)] },
    // Slow strings: each pair swells, and they drift against each other.
    pad: { alg: 4, fb: 3, ops: [
        op(3, 1, 36, 17, 4, 1, 0, 5), op(3, 1, 2, 16, 3, 1, 0, 6),
        op(7, 2, 42, 16, 4, 1, 0, 5), op(7, 1, 4, 15, 3, 1, 0, 6)] },
    // A round, hollow pipe for a tune heard from far off.
    pipe: { alg: 4, fb: 0, ops: [
        op(0, 2, 40, 24, 8, 2, 1, 7), op(2, 1, 0, 22, 4, 1, 1, 8),
        op(0, 3, 46, 26, 12, 4, 3, 7), op(6, 1, 6, 21, 4, 1, 1, 8)] },
    // Three pipes of an organ, struck with a chiff.
    organ: { alg: 7, fb: 2, ops: [
        op(0, 1, 6, 29, 2, 1, 0, 10), op(3, 2, 10, 29, 4, 1, 0, 10),
        op(7, 4, 18, 30, 8, 2, 1, 10), op(0, 6, 26, 31, 14, 6, 6, 10)] },
    // Iron struck on iron, ringing out of tune with itself.
    anvil: { alg: 4, fb: 6, ops: [
        op(2, 7, 30, 31, 15, 7, 8, 7), op(1, 1, 4, 31, 13, 4, 8, 8),
        op(6, 11, 36, 31, 17, 9, 9, 7), op(5, 3, 10, 31, 15, 6, 9, 8)] },
    // A music box: small, bright and soon gone.
    box: { alg: 4, fb: 0, ops: [
        op(0, 10, 44, 31, 18, 10, 9, 7), op(1, 2, 4, 31, 13, 5, 7, 7),
        op(0, 5, 48, 31, 16, 8, 8, 7), op(5, 4, 12, 31, 15, 6, 8, 7)] },
    // A thin double reed that leans on its notes.
    reed: { alg: 2, fb: 6, ops: [
        op(0, 1, 30, 27, 6, 2, 1, 8), op(3, 3, 36, 26, 7, 2, 1, 8),
        op(0, 2, 30, 25, 6, 2, 1, 8), op(7, 1, 0, 25, 4, 1, 1, 9)] },
    // Voices with no words, slow to rise.
    choir: { alg: 6, fb: 3, ops: [
        op(0, 1, 34, 20, 4, 1, 0, 6), op(3, 1, 2, 18, 3, 1, 0, 6),
        op(7, 1, 6, 17, 3, 1, 0, 6), op(1, 2, 16, 17, 4, 1, 0, 6)] },
    // A soft low string for the quiet places.
    low: { alg: 4, fb: 2, ops: [
        op(0, 1, 34, 28, 8, 2, 2, 8), op(0, 1, 0, 28, 5, 1, 3, 9),
        op(2, 2, 44, 28, 10, 4, 3, 8), op(2, 1, 8, 28, 6, 1, 3, 9)] },
};

// Who plays what, song by song: the tune, its second part, the harmony and the
// bass; how strongly the drums are struck, and the whole's level.
export const BANDS = {
    title:         { lead: "pipe", second: "pad", harm: "bell", bass: "low", drum: 0.45, level: 0.6 },
    town:          { lead: "pluck", second: "pipe", harm: "pluck", bass: "low", drum: 0.5, level: 0.62 },
    trail:         { lead: "lead", second: "pipe", harm: "pluck", bass: "bass", drum: 0.8, level: 0.68 },
    dungeon:       { lead: "organ", second: "pad", harm: "pluck", bass: "low", drum: 0.6, level: 0.62 },
    cistern:       { lead: "pipe", second: "pad", harm: "bell", bass: "low", drum: 0.45, level: 0.52 },
    vault:         { lead: "organ", second: "lead", harm: "bell", bass: "bass", drum: 0.8, level: 0.75 },
    works:         { lead: "bell", second: "pad", harm: "bell", bass: "bass", drum: 0.6, level: 0.9 },
    battle:        { lead: "lead", second: "lead", harm: "stab", bass: "bass", drum: 1, level: 0.7 },
    battleLosing:  { lead: "lead", second: "organ", harm: "stab", bass: "bass", drum: 1, level: 0.82 },
    battleWinning: { lead: "lead", second: "lead", harm: "stab", bass: "bass", drum: 1, level: 0.74 },
    victory:       { lead: "lead", second: "pluck", harm: "pluck", bass: "bass", drum: 0.8, level: 0.72 },
    gameover:      { lead: "pipe", second: "pad", harm: "bell", bass: "low", drum: 0.5, level: 0.62 },
    shop:          { lead: "pluck", second: "pipe", harm: "stab", bass: "bass", drum: 0.5, level: 0.6 },
    camp:          { lead: "pluck", second: "pad", harm: "pluck", bass: "low", drum: 0.45, level: 0.62 },
    inn:           { lead: "pipe", second: "pad", harm: "bell", bass: "low", drum: 0.4, level: 0.6 },
    pub:           { lead: "pipe", second: "pluck", harm: "pluck", bass: "bass", drum: 0.6, level: 0.62 },
    boss:          { lead: "lead", second: "lead", harm: "stab", bass: "bass", drum: 1, level: 1 },
    bossFinal:     { lead: "lead", second: "lead", harm: "stab", bass: "bass", drum: 1, level: 1 },
    ...SONG_BANDS,
    ...SHOP_BANDS,
};
const CARRIERS = [[3], [3], [3], [3], [1, 3], [1, 2, 3], [1, 2, 3], [0, 1, 2, 3]];

// How loud each voice stands, in the chip's own steps of 0.75 dB of cut.
const CUT = { lead: 7, twin: 15, harm: 15, bass: 3, echo: 23 };

// The drums, drawn in 8 bits: the kick at an eighth of the chip's rate, near
// 6.7 kHz, and the snare at twice that.
function samples() {
    let seed = 0x1ace;
    const hiss = () => { seed = (seed >> 1) ^ (seed & 1 ? 0xb400 : 0); return (seed & 0xff) / 127.5 - 1; };
    const draw = (secs, every, fn) => {
        const rate = CHIP_RATE / every, n = Math.floor(secs * rate), out = new Uint8Array(n);
        let phase = 0;
        for (let i = 0; i < n; i++) {
            const t = i / rate;
            const v = fn(t, (hz) => Math.sin(2 * Math.PI * (phase += hz / rate)));
            out[i] = Math.max(0, Math.min(255, Math.round(128 + 127 * v)));
        }
        return { every, data: out };
    };
    // The kick is one line: forty semitones falling onto 46 Hz.
    const kick = draw(0.24, 8, (t, sine) =>
        Math.max(-1, Math.min(1, 1.5 * sine(46 * Math.pow(2, 40 * Math.exp(-t * 52) / 12)))) *
        Math.min(1, (0.24 - t) / 0.13));
    const snare = draw(0.17, 4, (t, sine) =>
        0.55 * sine(178 + 150 * Math.exp(-t * 60)) * Math.exp(-t * 26) + 0.75 * hiss() * Math.exp(-t * 19));
    return { 1: kick, 2: snare, 4: kick, 5: snare };
}

const S = -1;                       // a held note, as the songs write it
const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
const OPS = [0, 8, 4, 12];          // where each operator's registers lie
const ROLL = 1 - Math.exp(-2 * Math.PI * 3390 / CHIP_RATE);     // the console's output rolls off at 3.4 kHz
const TURN = 32;                    // chip samples between touches of the pitch

export class MdDriver {
    constructor(tracks) {
        this.tracks = tracks;
        this.drums = samples();
        this.order = new SongOrder(tracks);
        this.band = BANDS.battle;
        this.levels = { lead: 1, harm: 1, bass: 1, drum: 1 };
        this.reset();
    }

    reset() {
        this.fm = new Ym2612();
        this.psg = new Sn76489();
        this.voices = Array.from({ length: 5 }, () => ({ name: null, note: 0, at: 0, off: 0, on: false, up: 0 }));
        this.square = [15, 15];
        this.hat = 15;
        this.drum = null;
        this.now = 0;
        this.echo = [];
        this.wait = 0;
        this.low = [0, 0]; this.dc = [0, 0]; this.last = [0, 0]; this.held = [0, 0];
        this.frac = 1;
        this.fm.write(0, 0x2b, 0x80);
        this.fm.write(0, 0x2a, 0x80);
        this.fm.write(1, 0xb6, 0xc0);
        for (let c = 0; c < 4; c++) this.psg.write(0x9f | (c << 5));
    }

    get song() { return this.order.song; }
    get step() { return this.order.step; }

    // A song from its start, or a floor's list of them from where it was left.
    play(name, list) {
        if (!this.tracks[name]) return;
        this.reset();
        this.order.play(name, list);
    }

    stop() { this.order.leave(); this.reset(); }

    // Another song, from the next bar line.
    then(name) { if (this.tracks[name]) this.order.then(name); }

    instrument(v, name, cut, pan) {
        const p = INSTRUMENTS[name], port = v > 2 ? 1 : 0, c = v % 3, W = (r, x) => this.fm.write(port, r + c, x);
        const voice = this.voices[v];
        if (voice.name !== name) {
            voice.name = name;
            p.ops.forEach((o, i) => {
                const r = OPS[i];
                W(0x30 + r, (o.dt << 4) | o.mul);
                W(0x50 + r, (o.ks << 6) | o.ar);
                W(0x60 + r, o.d1);
                W(0x70 + r, o.d2);
                W(0x80 + r, (o.sl << 4) | o.rr);
                W(0x40 + r, o.tl);
            });
            W(0xb0, (p.fb << 3) | p.alg);
        }
        for (const i of CARRIERS[p.alg]) W(0x40 + OPS[i], Math.min(127, p.ops[i].tl + cut));
        W(0xb4, pan);
    }

    pitch(v, f) {
        // The octave that keeps the most of the number's eleven bits.
        const n = f * (1 << 21) / CHIP_RATE;
        let block = 0;
        while (block < 7 && n / (1 << block) >= 2047.5) block++;
        const fnum = Math.min(2047, Math.round(n / (1 << block)));
        const port = v > 2 ? 1 : 0, c = v % 3;
        this.fm.write(port, 0xa4 + c, (block << 3) | (fnum >> 8));
        this.fm.write(port, 0xa0 + c, fnum & 255);
    }

    key(v, on) { this.fm.write(0, 0x28, (on ? 0xf0 : 0) | (v > 2 ? v + 1 : v)); }

    // Strike a note: up for one sample, then down.
    strike(v, name, note, level, cut, secs, curve = {}, pan = 0xc0) {
        if (!(level > 0.001)) return;
        this.instrument(v, name, cut + Math.round(-20 * Math.log10(Math.min(1, level)) / 0.75), pan);
        const voice = this.voices[v];
        this.key(v, false);
        Object.assign(voice, { note, at: this.now, off: this.now + Math.floor(secs * CHIP_RATE), on: true,
            up: 1, secs, snap: 0, fall: 1, bend: 0, glide: 0, off2: 0, sway: false }, curve);
        this.pitch(v, hz(note + voice.snap) * (1 + voice.off2));
    }

    // Where a voice's pitch is now: its note, the snap it falls from, the bend
    // it leaves by, and a slow sway once a long note has settled.
    follow(v) {
        const o = this.voices[v];
        if (!o.on || !(o.snap || o.bend || o.sway)) return;
        const t = (this.now - o.at) / CHIP_RATE;
        let n = o.note + o.snap * Math.exp(-t / o.fall);
        if (o.bend) {
            const from = Math.max(o.secs * 0.5, o.secs - o.glide);
            if (t > from) n += o.bend * Math.min(1, (t - from) / (o.secs - from));
        }
        if (o.sway && t > 0.18) n += 0.16 * Math.min(1, (t - 0.18) * 5) * Math.sin(t * 35);
        this.pitch(v, hz(n) * (1 + o.off2));
    }

    heldFor(row, i, from) {
        let n = 1, j = i;
        for (let k = 0; k < 31; k++) {
            if (++j >= row.length) j = from;
            if (row[j] !== S) break;
            n++;
        }
        return n;
    }

    beat() {
        const i = this.order.advance(), tr = this.tracks[this.song];
        const from = tr.loopStart || 0, len = tr.lead.length, L = this.levels;
        const band = this.band = BANDS[this.song] || BANDS.battle;
        const b = tr.bSectionRange;
        const tune = b && i >= b[0] && i < b[1] ? band.second : band.lead;
        const secs = 60 / tr.tempo / (tr.div || 2);
        this.wait += secs * CHIP_RATE;

        for (const e of this.echo) e.steps--;
        if (this.echo.length && this.echo[0].steps <= 0) {
            const e = this.echo.shift();
            this.strike(4, tune, e.note, L.lead, CUT.echo, secs * 0.9, {}, 0x80);
        }
        if (tr.lead[i] > 0) {
            const n = tr.lead[i], held = this.heldFor(tr.lead, i, from), last = (i + held - 1) % len;
            const bends = tr.bend && tr.bend[last];
            const after = tr.lead[i + held >= len ? from : i + held];
            const long = secs * (held - (bends ? 0 : 0.1));
            const curve = bends && after > 0 ? { bend: after - n, glide: secs * 2 }
                : tr.snap ? { snap: tr.snap.lead, fall: secs / 9 } : {};
            curve.sway = held >= 3 && !bends;
            this.strike(0, tune, n, L.lead, CUT.lead, long, curve);
            this.strike(1, tune, n, L.lead, CUT.twin, long, { ...curve, off2: 0.006 }, 0x40);
            if (held < 3 || !tr.bend) this.echo.push({ note: n, steps: 3 });
        }
        if (tr.harm[i] > 0) {
            const n = tr.harm[i], held = this.heldFor(tr.harm, i, from);
            // Where the boss's drums fall silent its stabs give way to bells.
            const bell = band.harm === "stab" && tr.drum[i] === 0 && tr.bass[i] === S;
            this.strike(2, bell ? "bell" : band.harm, n, L.harm, CUT.harm, secs * (held - 0.15), {}, 0x80);
            // A square an octave over it, dying away.
            this.tone(0, hz(n + 12));
            this.square[0] = L.harm > 0.001 ? 6 : 15;
        }
        if (tr.bass[i] > 0) {
            const held = this.heldFor(tr.bass, i, from);
            this.strike(3, band.bass, tr.bass[i], L.bass, CUT.bass, secs * (held - 0.12),
                tr.snap ? { snap: tr.snap.bass, fall: secs / 9 } : {});
        }
        const d = tr.drum[i];
        if (d && L.drum > 0.001) {
            if (this.drums[d]) this.drum = { ...this.drums[d], i: 0, n: 0 };
            if (d === 3 || d === 2 || d === 5) {
                this.psg.write(0xe4);                       // white, high
                this.hat = d === 3 ? 5 : 3;
            }
        }
    }

    tone(c, f) {
        const n = Math.max(2, Math.min(1023, Math.round(MASTER / 480 / f)));
        this.psg.write(0x80 | (c << 5) | (n & 15));
        this.psg.write(n >> 4);
    }

    // One chip sample.
    clock() {
        if (this.song) {
            if (this.wait <= 0) this.beat();
            this.wait--;
        }
        for (let v = 0; v < 5; v++) {
            const o = this.voices[v];
            if (!o.on) continue;
            if (o.up && this.now > o.at) { o.up = 0; this.key(v, true); }
            if (this.now >= o.off) { this.key(v, false); o.on = false; }
        }
        if (this.now % TURN === 0) for (let v = 0; v < 5; v++) this.follow(v);
        if (this.now % 888 === 0) {                          // sixty times a second
            for (let c = 0; c < 2; c++) {
                this.psg.write(0x90 | (c << 5) | Math.min(15, this.square[c]));
                if (this.square[c] < 15 && this.now % 1776 === 0) this.square[c]++;
            }
            this.psg.write(0xf0 | Math.min(15, this.hat));
            if (this.hat < 15) this.hat = Math.min(15, this.hat + 3);
        }
        const d = this.drum;
        if (d && d.n++ % d.every === 0) {
            const v = d.i < d.data.length ? d.data[d.i++] : 128;
            this.fm.write(0, 0x2a, Math.round(128 + (v - 128) * Math.min(1, this.levels.drum) * this.band.drum));
            if (d.i >= d.data.length) { this.drum = null; this.fm.write(0, 0x2a, 0x80); }
        }
        this.now++;
        this.fm.clock();
        this.psg.clock();
        // The console's line out: both chips, a gentle roll-off, no DC.
        const square = this.psg.out * 90;
        for (let s = 0; s < 2; s++) {
            const x = ((s ? this.fm.right : this.fm.left) + square) / 2000 * this.band.level;
            this.low[s] += ROLL * (x - this.low[s]);
            this.dc[s] += 0.0006 * (this.low[s] - this.dc[s]);
            this.last[s] = this.held[s];
            this.held[s] = this.low[s] - this.dc[s];
        }
    }

    // Fill two channels at the listener's sample rate.
    render(left, right, rate) {
        const by = CHIP_RATE / rate;
        for (let i = 0; i < left.length; i++) {
            this.frac += by;
            while (this.frac >= 1) { this.frac -= 1; this.clock(); }
            left[i] = this.last[0] + (this.held[0] - this.last[0]) * this.frac;
            right[i] = this.last[1] + (this.held[1] - this.last[1]) * this.frac;
        }
    }
}
