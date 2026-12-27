// The Mega Drive's two sound chips, register for register: the YM2612 of the
// first Japanese consoles (six FM voices of four operators, the sixth able to
// play 8-bit samples) and the SN76489 inside its video chip (three squares and
// a noise).  Pure arithmetic with no audio API, so it runs on the audio thread
// and in tests alike.
//
// Left out, as nothing here uses them and none is heard by itself: the timers,
// the CSM mode that keys voice 3 from one, the looping SSG envelopes (0x90)
// and the test registers.

export const MASTER = 53693175;              // the NTSC console's crystal
export const CHIP_RATE = MASTER / 1008;      // one YM2612 sample, about 53267 Hz

// The two tables in the chip: a quarter sine as attenuation, and its inverse
// power, both in steps of 1/256 of a halving.
const LOGSIN = Array.from({ length: 256 }, (_, i) =>
    Math.round(-Math.log2(Math.sin((i + 0.5) * Math.PI / 512)) * 256));
const POWER = Array.from({ length: 256 }, (_, i) =>
    Math.round(Math.pow(2, (255 - i) / 256) * 1024) << 2);

// Detune by key code, for settings 1 to 3.
const DETUNE = [
    [0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 6, 6, 7, 8, 8, 8, 8],
    [1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 6, 6, 7, 8, 8, 9, 10, 11, 12, 13, 14, 16, 16, 16, 16],
    [2, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 6, 6, 7, 8, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 20, 22, 22, 22, 22],
];

// How much an envelope moves on each of eight turns, by rate.
const STEPS = Array.from({ length: 64 }, (_, r) => {
    if (r < 2) return [0, 0, 0, 0, 0, 0, 0, 0];
    if (r < 4) return [0, 1, 0, 1, 0, 1, 0, 1];
    if (r < 6) return [0, 1, 0, 1, 0, 1, 0, 1];
    if (r < 8) return [0, 1, 1, 1, 0, 1, 1, 1];
    const lo = r < 48 ? 0 : 1 << ((r >> 2) - 12);
    const hi = r < 48 ? 1 : lo * 2;
    if (r >= 60) return Array(8).fill(8);
    const a = lo, b = hi;
    return r < 48
        ? [[0, 1, 0, 1, 0, 1, 0, 1], [0, 1, 0, 1, 1, 1, 0, 1], [0, 1, 1, 1, 0, 1, 1, 1], [0, 1, 1, 1, 1, 1, 1, 1]][r & 3]
        : [[a, a, a, a, a, a, a, a], [a, a, a, b, a, a, a, b], [a, b, a, b, a, b, a, b], [a, b, b, b, a, b, b, b]][r & 3];
});

const LFO_PERIOD = [108, 77, 71, 67, 62, 44, 8, 5];
const PM_A = ["77777777", "77777777", "77777711", "77771111", "77711110", "77110000", "77110000", "77110000"];
const PM_B = ["77777777", "77772222", "77722277", "77227722", "77277727", "77727721", "77727721", "77727721"];
const PM1 = PM_A.map((s) => Array.from(s, Number));
const PM2 = PM_B.map((s) => Array.from(s, Number));

const ATTACK = 0, DECAY = 1, SUSTAIN = 2, RELEASE = 3;
const SLOT = [0, 2, 1, 3];       // the registers name the operators 1 3 2 4

function operator() {
    return { dt: 0, mul: 0, tl: 0, ks: 0, ar: 0, am: 0, d1: 0, d2: 0, sl: 0, rr: 0,
        phase: 0, env: 0x3ff, state: RELEASE, on: false, want: false };
}

function voice() {
    return { op: [operator(), operator(), operator(), operator()], fnum: 0, block: 0,
        alg: 0, fb: 0, left: true, right: true, ams: 0, pms: 0, f0: 0, f1: 0 };
}

function keyCode(fnum, block) {
    const n4 = (fnum >> 10) & 1, a = (fnum >> 9) & 1, b = (fnum >> 8) & 1, c = (fnum >> 7) & 1;
    return (block << 2) | (n4 << 1) | (n4 ? a | b | c : a & b & c);
}

// One operator's sound: its place on the sine, bent by what drives it, at its
// attenuation.  14 bits with the sign.
function sound(phase, drive, att) {
    const p = ((phase >> 10) + drive) & 0x3ff;
    const q = p & 0x100 ? ~p & 0xff : p & 0xff;
    const a = LOGSIN[q] + (att << 2);
    const v = POWER[a & 0xff] >> (a >> 8);
    return p & 0x200 ? -v : v;
}

export class Ym2612 {
    constructor() {
        this.ch = Array.from({ length: 6 }, voice);
        this.high = 0;               // the block and top bits wait for the low
        this.high3 = 0;
        this.own3 = [[0, 0], [0, 0], [0, 0]];
        this.special = false;
        this.lfoOn = false; this.lfoRate = 0; this.lfoWait = -2; this.lfo = 0;
        this.turn = 0; this.third = 0;
        this.dac = 0; this.dacOn = false; this.keys = false;
        this.left = 0; this.right = 0;
    }

    write(port, reg, v) {
        if (reg < 0x30) {
            if (port) return;
            if (reg === 0x22) { this.lfoOn = (v & 8) !== 0; this.lfoRate = v & 7; }
            else if (reg === 0x27) this.special = (v & 0xc0) !== 0;
            else if (reg === 0x28) {
                if ((v & 3) === 3) return;
                const c = this.ch[(v & 3) + (v & 4 ? 3 : 0)];
                for (let i = 0; i < 4; i++) c.op[i].want = ((v >> (4 + i)) & 1) === 1;
                this.keys = true;
            } else if (reg === 0x2a) this.dac = (v & 0xff) - 128;
            else if (reg === 0x2b) this.dacOn = (v & 0x80) !== 0;
            return;
        }
        if ((reg & 3) === 3) return;
        const c = this.ch[(reg & 3) + (port ? 3 : 0)];
        if (reg < 0x90) {
            const o = c.op[SLOT[(reg >> 2) & 3]];
            switch (reg & 0xf0) {
            case 0x30: o.dt = (v >> 4) & 7; o.mul = v & 15; break;
            case 0x40: o.tl = v & 127; break;
            case 0x50: o.ks = v >> 6; o.ar = v & 31; break;
            case 0x60: o.am = v >> 7; o.d1 = v & 31; break;
            case 0x70: o.d2 = v & 31; break;
            case 0x80: o.sl = v >> 4; o.rr = v & 15; break;
            }
            return;
        }
        switch (reg & 0xfc) {
        case 0xa0: c.fnum = ((this.high & 7) << 8) | v; c.block = (this.high >> 3) & 7; break;
        case 0xa4: this.high = v & 0x3f; break;
        case 0xa8: if (!port) this.own3[reg & 3] = [((this.high3 & 7) << 8) | v, (this.high3 >> 3) & 7]; break;
        case 0xac: this.high3 = v & 0x3f; break;
        case 0xb0: c.alg = v & 7; c.fb = (v >> 3) & 7; break;
        case 0xb4: c.left = (v & 0x80) !== 0; c.right = (v & 0x40) !== 0; c.ams = (v >> 4) & 3; c.pms = v & 7; break;
        }
    }

    // The voice's pitch as each operator has it: all one, but for voice 3 in
    // its special mode.
    pitch(c, i) {
        if (this.special && c === this.ch[2] && i < 3) return this.own3[[1, 2, 0][i]];
        return [c.fnum, c.block];
    }

    rate(c, i, r) {
        if (!r) return 0;
        const [f, b] = this.pitch(c, i);
        return Math.min(63, r + (keyCode(f, b) >> (3 - c.op[i].ks)));
    }

    key(c, i, on) {
        const o = c.op[i];
        if (on && !o.on) {
            o.phase = 0;
            o.state = ATTACK;
            if (this.rate(c, i, o.ar * 2) >= 62) o.env = 0;
        } else if (!on && o.on) o.state = RELEASE;
        o.on = on;
    }

    envelope(c, i) {
        const o = c.op[i];
        const sl = o.sl === 15 ? 31 : o.sl;
        if (o.state === ATTACK && o.env === 0) o.state = DECAY;
        if (o.state === DECAY && o.env >= sl << 5) o.state = SUSTAIN;
        const r = this.rate(c, i, o.state === ATTACK ? o.ar * 2 : o.state === DECAY ? o.d1 * 2
            : o.state === SUSTAIN ? o.d2 * 2 : o.rr * 4 + 2);
        const shift = r >> 2;
        const n = shift < 11 ? 11 - shift : 0;
        if (this.turn & ((1 << n) - 1)) return;
        const by = STEPS[r][(this.turn >> n) & 7];
        if (o.state === ATTACK) {
            if (r < 62) o.env += (~o.env * by) >> 4;
        } else o.env = Math.min(0x3ff, o.env + by);
    }

    advance(c, i, bend) {
        const o = c.op[i];
        const [f, b] = this.pitch(c, i);
        let fn = f << 1;
        if (c.pms && this.lfoOn) {
            let l = bend & 15;
            if (l & 8) l ^= 15;
            const h = f >> 4;
            let by = (h >> PM1[c.pms][l]) + (h >> PM2[c.pms][l]);
            if (c.pms > 5) by <<= c.pms - 5;
            by >>= 2;
            fn = (bend & 16 ? fn - by : fn + by) & 0xfff;
        }
        let step = (fn << b) >> 2;
        const d = o.dt & 3;
        if (d) {
            const by = DETUNE[d - 1][keyCode(f, b)];
            step += o.dt & 4 ? -by : by;
        }
        step &= 0x1ffff;
        o.phase = (o.phase + (o.mul ? step * o.mul : step >> 1)) & 0xfffff;
    }

    // One sample, into left and right.  Keys pressed since the last take now:
    // to strike a held note again, let one sample pass with the key up.
    clock() {
        if (this.keys) {
            this.keys = false;
            for (const c of this.ch) for (let i = 0; i < 4; i++) this.key(c, i, c.op[i].want);
        }
        if (this.lfoOn) {
            if (++this.lfoWait >= LFO_PERIOD[this.lfoRate]) { this.lfoWait = 0; this.lfo = (this.lfo + 1) & 127; }
        } else { this.lfoWait = -2; this.lfo = 0; }
        // At rest the tremble is at its deepest, so an operator that listens to
        // it is quieter even with the oscillator off, as on the console.
        const tremble = this.lfo & 64 ? (this.lfo & 63) << 1 : (~this.lfo & 63) << 1;
        const bend = this.lfo >> 2;
        let envelopes = false;
        if (++this.third === 3) { this.third = 0; envelopes = true; this.turn = (this.turn + 1) & 0xfffffff; }
        let left = 0, right = 0;
        for (let k = 0; k < 6; k++) {
            const c = this.ch[k];
            for (let i = 0; i < 4; i++) {
                if (envelopes) this.envelope(c, i);
                this.advance(c, i, bend);
            }
            let out = k === 5 && this.dacOn ? this.dac * 2 : this.voiceOut(c, tremble);
            // The "ladder": this chip's converter jumps across zero, so that
            // quiet sounds are harsher than they were drawn.
            left += ladder(c.left ? out : 0);
            right += ladder(c.right ? out : 0);
        }
        this.left = left;
        this.right = right;
    }

    voiceOut(c, tremble) {
        const at = (i) => {
            const o = c.op[i];
            const am = o.am && c.ams ? tremble >> [8, 3, 1, 0][c.ams] : 0;
            return Math.min(0x3ff, o.env + (o.tl << 3) + am);
        };
        const play = (i, drive) => sound(c.op[i].phase, drive, at(i));
        const s1 = play(0, c.fb ? (c.f0 + c.f1) >> (10 - c.fb) : 0);
        c.f0 = c.f1;
        c.f1 = s1;
        let s2, s3, s4;
        switch (c.alg) {
        case 0: s2 = play(1, s1 >> 1); s3 = play(2, s2 >> 1); s4 = play(3, s3 >> 1); break;
        case 1: s2 = play(1, 0); s3 = play(2, (s1 + s2) >> 1); s4 = play(3, s3 >> 1); break;
        case 2: s2 = play(1, 0); s3 = play(2, s2 >> 1); s4 = play(3, (s1 + s3) >> 1); break;
        case 3: s2 = play(1, s1 >> 1); s3 = play(2, 0); s4 = play(3, (s2 + s3) >> 1); break;
        case 4: s2 = play(1, s1 >> 1); s3 = play(2, 0); s4 = play(3, s3 >> 1); break;
        case 5: s2 = play(1, s1 >> 1); s3 = play(2, s1 >> 1); s4 = play(3, s1 >> 1); break;
        case 6: s2 = play(1, s1 >> 1); s3 = play(2, 0); s4 = play(3, 0); break;
        default: s2 = play(1, 0); s3 = play(2, 0); s4 = play(3, 0);
        }
        // Nine bits, held at every addition: loud chords clip, as they did.
        const hold = (x) => Math.max(-256, Math.min(255, x));
        let sum = s4 >> 5;
        if (c.alg === 7) sum = hold(sum + (s1 >> 5));
        if (c.alg >= 4) sum = hold(sum + (s2 >> 5));
        if (c.alg >= 5) sum = hold(sum + (s3 >> 5));
        return sum;
    }
}

const ladder = (v) => (v < 0 ? v - 3 : v + 4);

// Louder to softer in 2 dB steps, and silence.
const PSG_LEVEL = Array.from({ length: 16 }, (_, i) => (i === 15 ? 0 : Math.pow(10, -i / 10)));

export class Sn76489 {
    constructor() {
        this.period = [1, 1, 1];
        this.volume = [15, 15, 15, 15];
        this.count = [1, 1, 1, 1];
        this.high = [1, 1, 1, 1];
        this.noise = 0;
        this.shift = 0x8000;
        this.latch = 0;
        this.owed = 0;
        this.out = 0;
    }

    write(v) {
        if (v & 0x80) this.latch = (v >> 4) & 7;
        const c = this.latch >> 1;
        if (this.latch & 1) this.volume[c] = v & 15;
        else if (c === 3) { this.noise = v & 7; this.shift = 0x8000; }
        else if (v & 0x80) this.period[c] = (this.period[c] & 0x3f0) | (v & 15);
        else this.period[c] = (this.period[c] & 15) | ((v & 63) << 4);
    }

    tick() {
        for (let c = 0; c < 3; c++)
            if (--this.count[c] <= 0) {
                this.count[c] = this.period[c] || 1;
                this.high[c] = this.period[c] > 1 ? -this.high[c] : 1;
            }
        if (--this.count[3] <= 0) {
            const r = this.noise & 3;
            this.count[3] = r === 3 ? this.period[2] || 1 : 16 << r;
            this.high[3] = -this.high[3];
            if (this.high[3] > 0) {
                const fed = this.noise & 4 ? (this.shift ^ (this.shift >> 3)) & 1 : this.shift & 1;
                this.shift = (this.shift >> 1) | (fed << 15);
            }
        }
    }

    // The mean over one YM2612 sample: 4.2 of this chip's own ticks.
    clock() {
        this.owed += 4.2;
        let sum = 0, n = 0;
        while (this.owed >= 1) {
            this.owed -= 1;
            this.tick();
            for (let c = 0; c < 3; c++) sum += this.high[c] * PSG_LEVEL[this.volume[c]];
            sum += ((this.shift & 1) * 2 - 1) * PSG_LEVEL[this.volume[3]];
            n++;
        }
        this.out = sum / n;
    }
}
