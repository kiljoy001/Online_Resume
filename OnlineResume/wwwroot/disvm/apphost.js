/*
 * The page's side of the application profile (WASM_PROFILE=app): files in,
 * a program run in slices on the page's own thread, pixels and scenes out.
 * The same file serves a browser and Node; it knows no particular program.
 */
'use strict';

const enc = new TextEncoder();
const dec = new TextDecoder();

export async function createApp(wasm, on = {}) {
	let ex, timer = null, over = false, busy = false;
	const bytes = (p, n) => new Uint8Array(ex.memory.buffer, p, n);
	const cstr = (p) => {
		const m = new Uint8Array(ex.memory.buffer, p);
		return dec.decode(m.slice(0, m.indexOf(0)));
	};
	/* what the page does with a call must not unwind the machine */
	const tell = (f, ...a) => {
		if (!f)
			return 0;
		try {
			f(...a);
			return 0;
		} catch (e) {
			console.error('disvm:', e);
			return -1;
		}
	};
	const clock = on.clock || (() => performance.now());
	const env = {
		/* emu's own waiting, which this profile never does */
		host_sleep: () => {},
		host_yield: () => {},
		host_console: (p, n) => { tell(on.console, dec.decode(bytes(p, n).slice())); },
		host_millisec: () => Math.floor(clock()) | 0,
		host_random: (p, n) => {
			const r = new Uint8Array(n);
			for (let i = 0; i < n; i += 65536)
				crypto.getRandomValues(r.subarray(i, Math.min(n, i + 65536)));
			bytes(p, n).set(r);
		},
		/* a page that throws here has not kept the file, and the write fails */
		host_kept: (name, p, n) => tell(on.kept, cstr(name), bytes(p, n).slice()),
		/* px is the whole screen, RGBA; only x0,y0..x1,y1 changed */
		host_draw: (p, w, h, r) => {
			const [x0, y0, x1, y1] = new Int32Array(ex.memory.buffer, r, 4);
			tell(on.draw, bytes(p, w * h * 4), w, h, x0, y0, x1, y1);
		},
		host_scene: (p, n) => { tell(on.scene, dec.decode(bytes(p, n).slice())); },
	};
	const mod = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm);
	ex = (await WebAssembly.instantiate(mod, { env })).exports;

	const given = (data, f) => {
		const p = ex.disvm_alloc(data.length || 1);
		if (!p)
			throw new Error('disvm: out of memory');
		bytes(p, data.length).set(data);
		try {
			return f(p);
		} finally {
			ex.disvm_free(p);
		}
	};
	const finish = (why) => {
		over = true;
		if (on.exit)
			on.exit(why);
	};
	const step = (ms) => {
		if (over)
			return -2;
		let r;
		try {
			r = ex.disvm_step(ms);
		} catch (e) {
			finish('fault: ' + e.message);
			throw e;
		}
		if (r === -2)
			finish(cstr(ex.disvm_exitmsg()));
		return r;
	};
	const pump = () => {
		timer = null;
		if (busy || over)
			return;
		busy = true;
		let r;
		try {
			r = step(8);
		} finally {
			busy = false;
		}
		if (r >= 0)
			timer = setTimeout(pump, r);
	};
	return {
		file(path, data, writable = false) {
			const d = typeof data === 'string' ? enc.encode(data) : data;
			if (given(enc.encode(path + '\0'), p => given(d, q =>
			    ex.disvm_file(p, q, d.length, writable ? 1 : 0))) < 0)
				throw new Error('disvm: cannot make ' + path);
		},
		begin(args, width, height) {
			const d = enc.encode(args.map(a => a + '\0').join(''));
			if (given(d, p => ex.disvm_begin(p, args.length, width, height)) < 0)
				throw new Error('disvm: ' + (cstr(ex.disvm_exitmsg()) || 'cannot begin'));
		},
		step,
		run: pump,
		/* one input line; the program sees it at its next slice */
		input(line) {
			if (over)
				return;
			const d = enc.encode(line.endsWith('\n') ? line : line + '\n');
			given(d, p => ex.disvm_input(p, d.length));
			if (timer !== null) {
				clearTimeout(timer);
				timer = null;
			}
			timer = setTimeout(pump, 0);
		},
		stop() {
			over = true;
			clearTimeout(timer);
			timer = null;
		},
		get over() { return over; },
	};
}
