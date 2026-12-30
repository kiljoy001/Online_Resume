// Web Audio sound effects and the facade over the FM music engine. The
// first pointer, touch or key press unlocks audio; M toggles the music.
// screenKind() names the screen showing, so the title song can start.

import { createNesBgm } from "./nes-bgm.js?v=17";
import { BURDEN_SOUNDS, createFarOff } from "./burden-sounds.js?v=1";

export function createRetroSfx({ screenKind }) {
    let ctx = null;
    let noiseBuf = null;
    function ensure() {
        if (!ctx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return null;
            // "playback": the audio thread keeps a bigger buffer, so the music
            // does not skip when the game's step or another tab holds the CPU.
            try { ctx = new AC({ latencyHint: "playback" }); } catch {
                try { ctx = new AC(); } catch { return null; }
            }
        }
        if (ctx.state === "suspended") ctx.resume().catch(() => {});
        if (!noiseBuf && ctx) {
            const len = Math.floor(ctx.sampleRate * 0.25);
            noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
            const d = noiseBuf.getChannelData(0);
            for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        }
        return ctx;
    }
    const unlock = (e) => {
        ensure();
        if (e && e.type === "keydown" && (e.key === "m" || e.key === "M")) {
            bgm.toggleMute();
            return;
        }
        const kind = screenKind();
        if (!kind || kind === "title") bgm.setTrack("title");
        bgm.ensureStarted();
        if (e && e.type === "pointerdown" && e.target && e.target.classList && e.target.classList.contains("vault-canvas")) {
            tone(580, 420, 0.045, "triangle", 0.12);
        }
    };
    window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
    window.addEventListener("touchstart", unlock, { capture: true, passive: true });
    window.addEventListener("keydown", unlock, { capture: true, passive: true });

    // The music: every song on an emulated Mega Drive's sound chips.
    const bgm = createNesBgm({ ensure, tone, noise });

    function tone(freq, freqEnd, dur, type, vol, delay = 0) {
        const c = ensure();
        if (!c) return;
        const t0 = c.currentTime + delay;
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t0);
        if (freqEnd !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(vol, t0 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(c.destination);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
    }

    // A slow swell: sines that rise from nothing and sink back, each a few
    // cents from the last so the chord beats against itself.
    function swell(freqs, dur, vol, delay = 0) {
        const c = ensure();
        if (!c) return;
        const t0 = c.currentTime + delay;
        freqs.forEach((f, i) => {
            const osc = c.createOscillator();
            const g = c.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(f, t0);
            osc.detune.setValueAtTime((i % 2 ? 1 : -1) * (6 + i * 3), t0);
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.linearRampToValueAtTime(vol, t0 + dur * 0.45);
            g.gain.linearRampToValueAtTime(0.0001, t0 + dur);
            osc.connect(g);
            g.connect(c.destination);
            osc.start(t0);
            osc.stop(t0 + dur + 0.05);
        });
    }

    function noise(dur, cutoff, vol, delay = 0) {
        const c = ensure();
        if (!c || !noiseBuf) return;
        const t0 = c.currentTime + delay;
        const src = c.createBufferSource();
        src.buffer = noiseBuf;
        const f = c.createBiquadFilter();
        f.type = "bandpass";
        f.frequency.setValueAtTime(cutoff, t0);
        f.Q.setValueAtTime(1.2, t0);
        const g = c.createGain();
        g.gain.setValueAtTime(vol, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(f);
        f.connect(g);
        g.connect(c.destination);
        src.start(t0);
        src.stop(t0 + dur + 0.02);
    }

    const kit = { tone, noise, swell }, farOff = createFarOff();

    return {
        setTrack(kind, burden, stands) { bgm.setTrack(kind, burden, stands); },
        setMood(input) { bgm.setMood(input); },
        // Now and then, on a burden's floor, something is heard from far off.
        listen(now, burden) {
            const name = ctx && farOff(now, burden);
            if (name) BURDEN_SOUNDS[burden].far[name](kit);
        },
        step(kind, burden) {
            const j = 0.92 + Math.random() * 0.16;
            if (kind === "trail") {
                noise(0.07, 680 * j, 0.14);
                tone(95 * j, 55 * j, 0.065, "triangle", 0.12);
            } else if (kind === "town") {
                tone(165 * j, 85 * j, 0.06, "triangle", 0.14);
                noise(0.045, 1400 * j, 0.08);
            } else {
                tone(115 * j, 58 * j, 0.075, "sine", 0.16);
                noise(0.05, 900 * j, 0.07);
                if (BURDEN_SOUNDS[burden]) BURDEN_SOUNDS[burden].step(kit, j);
            }
        },
        turn() {
            noise(0.04, 1600, 0.055);
        },
        chest() {
            const notes = [523.25, 659.25, 783.99, 1046.5];
            notes.forEach((n, i) => tone(n, n * 1.01, 0.24, "triangle", 0.22, i * 0.065));
            tone(1046.5, 1046.5, 0.38, "sine", 0.16, 0.20);
        },
        battleStart(burden) {
            if (BURDEN_SOUNDS[burden]) BURDEN_SOUNDS[burden].fight(kit);
            tone(146.8, 142.0, 0.18, "sawtooth", 0.18, 0.00);
            tone(174.6, 170.0, 0.18, "sawtooth", 0.18, 0.09);
            tone(220.0, 212.0, 0.36, "sawtooth", 0.22, 0.18);
        },
        victory() {
            // A drum and a rising glint under the first notes of the victory song (A C E A)
            tone(110, 55, 0.4, "sine", 0.24);
            const notes = [440, 523.25, 659.25, 880];
            notes.forEach((n, i) => tone(n, n, i === 3 ? 0.36 : 0.12, "triangle", 0.16, i * 0.07));
        },
        levelUp() {
            // Sparkling rising major-9th RPG level-up chime
            const notes = [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98];
            notes.forEach((n, i) => {
                tone(n, n * 1.005, i === notes.length - 1 ? 0.48 : 0.16, "triangle", 0.22, i * 0.055);
                tone(n * 0.5, n * 0.5, 0.18, "sine", 0.12, i * 0.055);
            });
        },
        statUp() {
            // Crisp stat-point boost chime
            tone(659.25, 880.0, 0.10, "triangle", 0.20, 0.00);
            tone(1046.5, 1046.5, 0.18, "sine", 0.18, 0.055);
        },
        // force, 0 to 1, is how hard it lands (battle-overlay.js weigh).
        fx(type, force = 0.4) {
            if (type >= 1 && type <= 3 && force > 0.6) {
                // under a heavy one, a drum and a crack
                tone(74, 26, 0.38, "sine", 0.34 * force);
                noise(0.06, 3400, 0.22 * force);
            }
            if (type === 1) {
                const j = 0.9 + Math.random() * 0.2;
                noise(0.12, 2200 * j, 0.18 + 0.16 * force);
                tone(180 * j, 48, 0.15, "sawtooth", 0.24, 0.02);
                tone(95 * j, 38, 0.17, "triangle", 0.26, 0.02);
            } else if (type === 2) {
                noise(0.24, 1200, 0.20);
                tone(260, 680, 0.24, "sawtooth", 0.18);
                tone(520, 1040, 0.28, "sine", 0.16, 0.05);
            } else if (type === 3) {
                tone(440, 390, 0.44, "sine", 0.20);
                tone(453, 398, 0.44, "triangle", 0.18);
                tone(110, 62, 0.38, "sawtooth", 0.18);
            } else if (type === 4) {
                tone(440, 440, 0.22, "sine", 0.18, 0.00);
                tone(554.37, 554.37, 0.24, "sine", 0.18, 0.06);
                tone(659.25, 659.25, 0.32, "triangle", 0.20, 0.12);
            } else if (type === 5) {
                tone(520, 480, 0.22, "square", 0.14);
                tone(790, 740, 0.26, "triangle", 0.16);
            }
        },
        // One of the party is struck: duller than striking, and lower.
        hurt(force = 0.4) {
            const j = 0.93 + Math.random() * 0.14;
            noise(0.16, 520 * j, 0.24 + 0.14 * force);
            tone(150 * j, 40, 0.22, "square", 0.10 + 0.08 * force);
            tone(82 * j, 30, 0.28, "sine", 0.22 + 0.14 * force, 0.01);
        },
        // Air, where somebody was.
        miss() {
            noise(0.10, 1500, 0.09);
            noise(0.09, 3200, 0.06, 0.05);
        },
        // The results, told a line at a time.
        tell(what, n = 0) {
            const up = Math.pow(2, [0, 0, 2, 4, 7, 9, 12, 14][Math.min(7, n)] / 12);   // up the scale of the song
            if (what === "won") this.victory();
            else if (what === "level") this.levelUp();
            else if (what === "gold") this.play("coin");
            else if (what === "loot") this.chest();
            else tone(523.25 * up, 523.25 * up, 0.07, "square", 0.09);
        },
        play(name) {
            // Exploration, item, waystone, shop, inn, and dungeon event SFX
            if (name === "waystone") {
                // Ethereal shimmering warp-recall arpeggio + portal whoosh
                noise(0.42, 1600, 0.12, 0.0);
                [392.0, 523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
                    tone(f, f * 1.06, 0.18, "triangle", 0.17, i * 0.055);
                    tone(f * 2.0, f * 2.04, 0.14, "sine", 0.09, i * 0.055 + 0.02);
                });
            } else if (name === "fell") {
                // A beaten monster comes apart: a hiss that climbs away over a sinking growl
                noise(0.70, 900, 0.16, 0.0);
                noise(0.40, 3200, 0.08, 0.30);
                tone(240, 44, 0.62, "sawtooth", 0.16, 0.0);
                tone(660, 1480, 0.55, "triangle", 0.07, 0.12);
            } else if (name === "use") {
                // Bright JRPG potion/item restore sparkle
                tone(523.25, 659.25, 0.11, "sine", 0.18, 0.00);
                tone(659.25, 783.99, 0.12, "triangle", 0.18, 0.065);
                tone(1046.5, 1046.5, 0.20, "sine", 0.17, 0.13);
            } else if (name === "equip") {
                // Crisp metallic armor/weapon latch clink
                noise(0.04, 4200, 0.12, 0.0);
                tone(620, 880, 0.06, "square", 0.12, 0.0);
                tone(980, 1240, 0.09, "triangle", 0.14, 0.045);
            } else if (name === "coin") {
                // Classic NES 2-note shop coin jingle (B5 -> E6)
                tone(987.77, 987.77, 0.075, "square", 0.13, 0.0);
                tone(1318.51, 1318.51, 0.22, "square", 0.13, 0.07);
            } else if (name === "chair") {
                // A chair drawn up: a wooden scrape and a creak
                noise(0.13, 700, 0.10, 0.0);
                tone(210, 260, 0.09, "sawtooth", 0.05, 0.03);
                tone(120, 78, 0.07, "triangle", 0.16, 0.14);
            } else if (name === "mugs") {
                // A round set down: coins, then mugs on the table and one clink
                tone(987.77, 987.77, 0.06, "square", 0.09, 0.0);
                tone(1318.51, 1318.51, 0.12, "square", 0.09, 0.05);
                [0.20, 0.29, 0.37].forEach((t) => { tone(150, 70, 0.07, "triangle", 0.20, t); noise(0.03, 900, 0.10, t); });
                tone(2093, 2070, 0.22, "sine", 0.10, 0.52);
            } else if (name === "rest") {
                // Warm inn lullaby harp chord
                [261.63, 329.63, 392.0, 523.25, 659.25].forEach((f, i) => {
                    tone(f, f, 0.34, "triangle", 0.15, i * 0.09);
                });
            } else if (name === "secret") {
                // Secret discovery chime + stone slide
                noise(0.30, 420, 0.16, 0.0);
                [392.0, 369.99, 311.13, 220.0, 207.65, 329.63, 415.30, 523.25].forEach((f, i) => {
                    tone(f, f, 0.11, "triangle", 0.15, i * 0.065);
                });
            } else if (name === "lever") {
                // A rune-lever thrown: iron clunk, a ratchet, one rune note
                noise(0.05, 900, 0.20, 0.0);
                tone(196, 98, 0.16, "square", 0.14, 0.02);
                [0, 1, 2].forEach((i) => noise(0.018, 2600, 0.10, 0.08 + i * 0.05));
                tone(587.33, 587.33, 0.30, "triangle", 0.12, 0.26);
            } else if (name === "seal") {
                // The last lever: the seal grinds open, then a falling rune chord
                noise(1.1, 260, 0.20, 0.0);
                tone(110, 55, 0.9, "sawtooth", 0.10, 0.05);
                [783.99, 659.25, 523.25, 392.0, 261.63].forEach((f, i) => {
                    tone(f, f, 0.24, "triangle", 0.13, 0.55 + i * 0.09);
                });
            } else if (name === "sealed") {
                // The stair still sealed: a dull stone knock and a low hum
                noise(0.08, 500, 0.16, 0.0);
                tone(130.81, 123.47, 0.42, "sine", 0.12, 0.03);
            } else if (name === "door") {
                // A latch, then a hinge that wants oil
                noise(0.04, 1200, 0.18, 0.0);
                tone(140, 210, 0.34, "sawtooth", 0.045, 0.06);
                noise(0.10, 320, 0.14, 0.38);
            } else if (name === "spin") {
                // Stone on stone, and the room going round
                noise(0.30, 240, 0.18, 0.0);
                tone(300, 150, 0.36, "sine", 0.10, 0.04);
                tone(224, 112, 0.36, "sine", 0.08, 0.12);
            } else if (name === "gate") {
                // Chain over a wheel, and iron going up a long way off
                for (let i = 0; i < 9; i++) noise(0.025, 2200 + (i % 3) * 300, 0.11, i * 0.12);
                tone(82.41, 110, 1.1, "sawtooth", 0.07, 0.1);
                noise(0.16, 300, 0.20, 1.2);
            } else if (name === "climb") {
                // Hands and boots on rungs, slow
                for (let i = 0; i < 5; i++) {
                    noise(0.03, 1500 + i * 120, 0.09, i * 0.2);
                    tone(220 - i * 6, 200 - i * 6, 0.05, "triangle", 0.06, i * 0.2 + 0.02);
                }
            } else if (name === "howl") {
                // Wolves past the gate: one long howl, and another answering
                tone(392, 523.25, 1.1, "sine", 0.05, 0.0);
                tone(523.25, 349.23, 0.9, "sine", 0.05, 1.05);
                tone(349.23, 466.16, 1.0, "sine", 0.035, 1.6);
                tone(466.16, 311.13, 0.9, "sine", 0.035, 2.55);
            } else if (name === "voice") {
                // Under the slab, a voice: words too low to make out
                for (let i = 0; i < 6; i++) {
                    const f = 110 + ((i * 37) % 5) * 9;
                    tone(f, f * 0.94, 0.28, "sawtooth", 0.018, i * 0.32);
                    noise(0.24, 420 + (i % 3) * 120, 0.03, i * 0.32);
                }
            } else if (name === "notice") {
                // Old paper, handled: a dry rustle and a crackle
                noise(0.16, 2600, 0.06, 0.0);
                noise(0.10, 4200, 0.04, 0.12);
                noise(0.05, 1800, 0.05, 0.24);
            } else if (name === "snuff") {
                // A flame pinched out, close by: a soft breath of air
                noise(0.22, 700, 0.07, 0.0);
                tone(180, 90, 0.18, "sine", 0.03, 0.02);
            } else if (name === "clunk") {
                // Somewhere under the floor, a dead machine turns one tooth
                noise(0.12, 300, 0.22, 0.0);
                tone(82.41, 61.74, 0.45, "square", 0.10, 0.0);
                noise(0.05, 2200, 0.08, 0.32);
                tone(55, 41.2, 0.8, "sine", 0.12, 0.05);
            } else if (name === "scurry") {
                // Many small feet, all running the same way, then nothing
                for (let i = 0; i < 14; i++)
                    noise(0.012, 3000 + (i % 3) * 700, 0.06 * (1 - i / 16), i * 0.034);
            } else if (name === "breath") {
                // An out-breath with no one there to breathe it
                noise(0.9, 380, 0.05, 0.0);
                noise(0.7, 900, 0.025, 0.15);
            } else if (name === "hum") {
                // The iron sings, though no one struck it
                swell([110, 164.81, 220, 277.18], 4.0, 0.035);
            } else if (name === "disarm") {
                // Wayfarer mechanical click + bright disarm chime
                noise(0.035, 3600, 0.14, 0.0);
                tone(740, 987.77, 0.09, "triangle", 0.16, 0.04);
                tone(1174.66, 1174.66, 0.16, "sine", 0.14, 0.11);
            } else if (name === "trap") {
                // Sharp iron snap + low pit thud
                noise(0.16, 1900, 0.26, 0.0);
                tone(220, 55, 0.22, "sawtooth", 0.22, 0.02);
                tone(110, 42, 0.24, "triangle", 0.24, 0.04);
            } else if (name === "shrine") {
                // Warm cathedral sanctuary chord
                [293.66, 440.0, 554.37, 659.25, 880.0].forEach((f, i) => {
                    tone(f, f, 0.42, "sine", 0.14, i * 0.06);
                });
            } else if (name === "fountain") {
                // Shimmering aqua water harp
                [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
                    tone(f, f * 1.02, 0.22, "sine", 0.14, i * 0.055);
                });
            } else if (name === "curse") {
                // Eerie descending tritone curse
                [392.0, 369.99, 277.18, 196.0].forEach((f, i) => {
                    tone(f, f * 0.94, 0.22, "sawtooth", 0.14, i * 0.085);
                });
            }
        },
    };
}
