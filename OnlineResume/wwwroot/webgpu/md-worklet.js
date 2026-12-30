// The music's own place on the audio thread: the driver and its chips run
// here, so a busy game cannot make the music stumble.

import { MdDriver } from "./md-driver.js?v=8";
import { TRACKS } from "./nes-bgm.js?v=17";

registerProcessor("mega-drive", class extends AudioWorkletProcessor {
    constructor() {
        super();
        this.driver = new MdDriver(TRACKS);
        this.port.onmessage = (e) => {
            const m = e.data, d = this.driver;
            if (m.levels) d.levels = m.levels;
            if (m.play) d.play(m.play, m.keep);
            if (m.then) d.then(m.then);
            if (m.stop) d.stop();
        };
    }

    process(_, [out]) {
        if (this.driver.song) this.driver.render(out[0], out[1] || new Float32Array(out[0].length), sampleRate);
        return true;
    }
});
