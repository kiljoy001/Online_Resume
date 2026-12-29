/* draw9 WebGPU presenter.
 *
 * The C# Draw9WebGpuTarget keeps draw9mem authoritative and sends one
 * frame: dirty image uploads plus rectangle draws.  Rectangles that map
 * onto a texture blend are composed here in WGSL; anything the target
 * could not express (lines, polygons, ellipses, text, non-Porter-Duff
 * ops) arrives as a full-screen upload and is blitted as-is.
 */
(function () {
    "use strict";

    const WGSL = `
struct VIn {
    @location(0) pos: vec2f,
    @location(1) uv: vec2f,
};
struct VOut {
    @builtin(position) pos: vec4f,
    @location(0) uv: vec2f,
};
@vertex
fn vs(v: VIn) -> VOut {
    return VOut(vec4f(v.pos, 0.0, 1.0), v.uv);
}
@group(0) @binding(0) var tex: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@fragment
fn fs(v: VOut) -> @location(0) vec4f {
    return textureSample(tex, samp, v.uv);
}
`;

    const state = {
        canvas: null,
        width: 0,
        height: 0,
        gpu: false,
        device: null,
        context: null,
        format: null,
        pipelineOver: null,
        pipelineCopy: null,
        bindGroupLayout: null,
        images: new Map(),       // id -> { texture, view, sampler, width, height }
        sprites: new Map(),      // 2D fallback -> { canvas, ctx, width, height }
        two: null,
        fallback: null,          // overlay canvas for the 2D fallback
        lastFrame: null,         // replayed if the GPU device is lost
        drawBuffer: null,
        frames: 0,
        uploads: 0,
        draws: 0,
        bytes: 0,
        frameMs: 0,
        lastError: null,
    };

    function get(obj, camel, pascal) {
        return obj[camel] !== undefined ? obj[camel] : obj[pascal];
    }

    function decode(s) {
        if (typeof s !== "string") return new Uint8Array(s || []);
        const raw = atob(s);
        const out = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
        return out;
    }

    /* Open a graphics device again after the browser has dropped it: a
     * machine left on overnight, a driver reset, a phone short of memory.
     * open() is tried until it answers true, less often as it goes on, not
     * while the page is hidden, and at once when the player comes back. */
    const AGAIN_MS = [500, 1000, 2000, 5000, 10000, 30000];
    function gpuAgain(open) {
        return new Promise((done) => {
            let tries = 0, timer = 0, busy = false;
            const go = async () => {
                clearTimeout(timer);
                if (busy || document.hidden) return;
                busy = true;
                let open_ = false;
                try { open_ = await open(); }
                catch (error) { console.warn("WebGPU is not back yet:", error); }
                busy = false;
                if (!open_) {
                    timer = setTimeout(go, AGAIN_MS[Math.min(tries++, AGAIN_MS.length - 1)]);
                    return;
                }
                document.removeEventListener("visibilitychange", go);
                window.removeEventListener("focus", go);
                window.removeEventListener("pointerdown", go);
                done();
            };
            document.addEventListener("visibilitychange", go);
            window.addEventListener("focus", go);
            window.addEventListener("pointerdown", go);
            go();
        });
    }
    window.gpuAgain = gpuAgain;

    // The interface on a new device: its images from the copies kept here,
    // and the last frame, in place of the 2D canvas that stood in.
    async function reopen(canvas) {
        const gone = () => state.canvas !== canvas || !canvas.isConnected || state.gpu;
        if (gone()) return true;        // started again, or left, meanwhile
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) return false;
        const device = await adapter.requestDevice();
        if (gone()) { device.destroy(); return true; }
        openDevice(canvas, device);
        for (const [id, sprite] of state.sprites) {
            const image = ensureTexture(id, sprite.width, sprite.height);
            const { width, height } = sprite.canvas;
            device.queue.writeTexture({ texture: image.texture },
                sprite.ctx.getImageData(0, 0, width, height).data,
                { bytesPerRow: width * 4, rowsPerImage: height }, { width, height });
        }
        if (state.lastFrame) gpuFrame(state.lastFrame);
        if (state.fallback) { state.fallback.remove(); state.fallback = null; }
        state.two = null;
        state.lastError = null;
        return true;
    }

    async function init(canvas, width, height, useGpu) {
        state.canvas = canvas;
        state.width = width;
        state.height = height;
        canvas.width = width;
        canvas.height = height;

        if (useGpu !== false && navigator.gpu) {
            try {
                const adapter = await navigator.gpu.requestAdapter();
                if (adapter) {
                    openDevice(canvas, await adapter.requestDevice());
                    return true;
                }
            } catch (error) {
                console.warn("draw9: WebGPU unavailable, using 2D fallback", error);
            }
        }

        // The canvas already has a WebGPU context (or never had GPU):
        // a 2D context on the same element is unavailable then, so
        // present through an overlay canvas instead.
        if (state.context) {
            ensureFallback();
        } else {
            state.two = canvas.getContext("2d", { alpha: true });
        }
        return false;
    }

    // Everything the interface is drawn with, on this device.
    function openDevice(canvas, device) {
        const context = canvas.getContext("webgpu");
        const format = navigator.gpu.getPreferredCanvasFormat();
        context.configure({ device, format, alphaMode: "premultiplied" });
        const module = device.createShaderModule({ code: WGSL });
        const bindGroupLayout = device.createBindGroupLayout({
            entries: [
                {
                    binding: 0,
                    visibility: GPUShaderStage.FRAGMENT,
                    texture: { sampleType: "float" },
                },
                {
                    binding: 1,
                    visibility: GPUShaderStage.FRAGMENT,
                    sampler: { type: "filtering" },
                },
            ],
        });
        const pipelineLayout = device.createPipelineLayout({
            bindGroupLayouts: [bindGroupLayout],
        });

        const makePipeline = (blend) => device.createRenderPipeline({
            layout: pipelineLayout,
            vertex: {
                module,
                entryPoint: "vs",
                buffers: [{
                    arrayStride: 16,
                    attributes: [
                        { shaderLocation: 0, offset: 0, format: "float32x2" },
                        { shaderLocation: 1, offset: 8, format: "float32x2" },
                    ],
                }],
            },
            fragment: {
                module,
                entryPoint: "fs",
                targets: [{ format, blend }],
            },
            primitive: { topology: "triangle-list" },
        });

        // Work the device refuses is dropped without a word, and
        // the page would stay black: draw in 2D from then on.
        device.addEventListener("uncapturederror", (event) => {
            if (state.device !== device || !state.gpu) return;
            state.gpu = false;
            state.lastError = "gpu error: " + event.error.message;
            console.error("draw9: WebGPU error, using 2D fallback", event.error.message);
            ensureFallback();
            replayLastFrame();
        });
        device.lost.then(info => {
            if (state.device !== device) return;
            state.gpu = false;
            state.lastError = "device lost: " + info.message;
            console.error("draw9: WebGPU device lost", info);
            ensureFallback();
            // The game may be idle on this frame (blocked
            // on input), so replay it or the page stays
            // black until the next input arrives. A GPU
            // process reset can also clear every canvas
            // bitmap after the loss, so repaint again once
            // things settle.
            replayLastFrame();
            setTimeout(replayLastFrame, 1000);
            setTimeout(replayLastFrame, 3000);
            gpuAgain(() => reopen(canvas));
        });
        state.images.clear();       // those of the device before, if any
        state.quadBuffer = state.vertexBuffer = null;
        state.vertexBufferSize = 0;
        state.gpu = true;
        state.device = device;
        state.context = context;
        state.format = format;
        state.bindGroupLayout = bindGroupLayout;
        state.pipelineOver = makePipeline({
            color: {
                srcFactor: "src-alpha",
                dstFactor: "one-minus-src-alpha",
                operation: "add",
            },
            alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
        });
        state.pipelineCopy = makePipeline(undefined);
    }

    function replayLastFrame() {
        if (!state.lastFrame || !state.two) return;
        try { twoFrame(state.lastFrame); }
        catch (e) { console.error("draw9 fallback replay failed", e); }
    }

    /* Present 2D frames on an overlay canvas above the WebGPU one.
     * Used from when the GPU device is lost until there is another: the
     * WebGPU canvas shows no frame till then, and its context type cannot
     * change. */
    function ensureFallback() {
        if (state.two || !state.canvas) return;
        const overlay = document.createElement("canvas");
        overlay.width = state.width;
        overlay.height = state.height;
        // Laid out by the page's own rule for the canvas it stands in for,
        // which may be wider than the frame that shows it.
        overlay.className = state.canvas.className;
        overlay.style.cssText =
            "position:absolute;inset:0;" +
            (overlay.className ? "" : "width:100%;height:100%;") +
            "z-index:2;display:block;pointer-events:none;" +
            "image-rendering:pixelated;";
        state.canvas.parentElement &&
            state.canvas.parentElement.appendChild(overlay);
        state.fallback = overlay;
        state.two = overlay.getContext("2d", { alpha: true });
    }

    function cacheUpload(u) {
        const id = get(u, "id", "Id");
        const width = get(u, "width", "Width");
        const height = get(u, "height", "Height");
        const sprite = twoDImage(id, width, height);
        const rgba = decode(get(u, "rgba", "Rgba"));
        const x = get(u, "x", "X");
        const y = get(u, "y", "Y");
        const w = get(u, "w", "W");
        const h = get(u, "h", "H");
        if (w > 0 && h > 0) {
            sprite.ctx.putImageData(
                new ImageData(new Uint8ClampedArray(rgba.buffer.slice(0)), w, h),
                x, y);
        }
    }

    function ensureTexture(id, width, height) {
        let image = state.images.get(id);
        if (image && image.width === width && image.height === height) return image;
        if (image && image.texture) image.texture.destroy();

        const texture = state.device.createTexture({
            size: [Math.max(1, width), Math.max(1, height), 1],
            format: "rgba8unorm",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        const view = texture.createView();
        const sampler = state.device.createSampler({
            magFilter: "nearest",
            minFilter: "nearest",
        });
        image = {
            texture, view, sampler,
            width: Math.max(1, width), height: Math.max(1, height),
            bind: null,
        };
        image.bind = state.device.createBindGroup({
            layout: state.bindGroupLayout,
            entries: [
                { binding: 0, resource: view },
                { binding: 1, resource: sampler },
            ],
        });
        state.images.set(id, image);
        return image;
    }

    function upload(image, u) {
        const rgba = decode(get(u, "rgba", "Rgba"));
        const x = get(u, "x", "X");
        const y = get(u, "y", "Y");
        const w = get(u, "w", "W");
        const h = get(u, "h", "H");
        if (w <= 0 || h <= 0) return;

        // WebGPU requires a 256-byte-aligned bytesPerRow.  Font atlases are
        // 475, 950 or 1425 pixels wide, so pad each row before uploading.
        const rowBytes = w * 4;
        const aligned = Math.ceil(rowBytes / 256) * 256;
        let data = rgba;
        if (aligned !== rowBytes) {
            data = new Uint8Array(aligned * h);
            for (let row = 0; row < h; row++) {
                data.set(rgba.subarray(row * rowBytes, (row + 1) * rowBytes),
                    row * aligned);
            }
        }
        image.texture && state.device.queue.writeTexture(
            { texture: image.texture, origin: { x, y } },
            data,
            { bytesPerRow: aligned, rowsPerImage: h },
            { width: w, height: h, depthOrArrayLayers: 1 });
    }

    function vertices(draw) {
        const x = get(draw, "dstX", "DstX");
        const y = get(draw, "dstY", "DstY");
        const w = get(draw, "dstW", "DstW");
        const h = get(draw, "dstH", "DstH");
        const sx = get(draw, "srcX", "SrcX");
        const sy = get(draw, "srcY", "SrcY");
        const src = state.images.get(get(draw, "src", "Src"));
        const sw = src ? src.width : 1;
        const sh = src ? src.height : 1;
        const u0 = sx / sw, v0 = sy / sh;
        const u1 = (sx + w) / sw, v1 = (sy + h) / sh;

        const x0 = (x / state.width) * 2 - 1;
        const y0 = 1 - (y / state.height) * 2;
        const x1 = ((x + w) / state.width) * 2 - 1;
        const y1 = 1 - ((y + h) / state.height) * 2;

        return new Float32Array([
            x0, y0, u0, v0,  x1, y0, u1, v0,  x1, y1, u1, v1,
            x0, y0, u0, v0,  x1, y1, u1, v1,  x0, y1, u0, v1,
        ]);
    }

    function gpuFrame(frame) {
        const device = state.device;
        const uploads = get(frame, "uploads", "Uploads") || [];
        for (const u of uploads) {
            const id = get(u, "id", "Id");
            const image = ensureTexture(id, get(u, "width", "Width"), get(u, "height", "Height"));
            upload(image, u);
            cacheUpload(u); // keep a CPU copy so a lost device can fall back
        }

        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
            colorAttachments: [{
                view: state.context.getCurrentTexture().createView(),
                clearValue: { r: 0, g: 0, b: 0, a: 0 },
                loadOp: "clear",
                storeOp: "store",
            }],
        });

        const fallback = get(frame, "screenFallback", "ScreenFallback");
        if (fallback) {
            const screen = state.images.get(0);
            if (screen) {
                pass.setPipeline(state.pipelineCopy);
                pass.setBindGroup(0, screen.bind);
                if (!state.quadBuffer) {
                    const data = new Float32Array([
                        -1, 1, 0, 0,  1, 1, 1, 0,  1, -1, 1, 1,
                        -1, 1, 0, 0,  1, -1, 1, 1,  -1, -1, 0, 1,
                    ]);
                    state.quadBuffer = device.createBuffer({
                        size: data.byteLength,
                        usage: GPUBufferUsage.VERTEX,
                        mappedAtCreation: true,
                    });
                    new Float32Array(state.quadBuffer.getMappedRange()).set(data);
                    state.quadBuffer.unmap();
                }
                pass.setVertexBuffer(0, state.quadBuffer);
                pass.draw(6);
            }
        } else {
            const draws = (get(frame, "draws", "Draws") || []).filter(draw =>
                state.images.get(get(draw, "src", "Src")));
            if (draws.length > 0) {
                // Reuse a single growable GPU vertex buffer across frames (no per-frame GPU buffer leak).
                const data = new Float32Array(draws.length * 6 * 4);
                let at = 0;
                for (const draw of draws) {
                    data.set(vertices(draw), at);
                    at += 24;
                }
                if (!state.vertexBuffer || state.vertexBufferSize < data.byteLength) {
                    if (state.vertexBuffer) state.vertexBuffer.destroy();
                    const allocSize = Math.max(data.byteLength, 4096);
                    state.vertexBuffer = device.createBuffer({
                        size: allocSize,
                        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
                    });
                    state.vertexBufferSize = allocSize;
                }
                device.queue.writeBuffer(state.vertexBuffer, 0, data);
                pass.setVertexBuffer(0, state.vertexBuffer);

                at = 0;
                for (const draw of draws) {
                    const src = state.images.get(get(draw, "src", "Src"));
                    const x0 = Math.max(0, get(draw, "clipX0", "ClipX0"));
                    const y0 = Math.max(0, get(draw, "clipY0", "ClipY0"));
                    const x1 = Math.min(state.width, get(draw, "clipX1", "ClipX1"));
                    const y1 = Math.min(state.height, get(draw, "clipY1", "ClipY1"));
                    if (x1 > x0 && y1 > y0) {
                        pass.setScissorRect(x0, y0, x1 - x0, y1 - y0);
                        const op = get(draw, "op", "Op");
                        pass.setPipeline(op === 10 ? state.pipelineCopy : state.pipelineOver);
                        pass.setBindGroup(0, src.bind);
                        pass.draw(6, 1, at);
                    }
                    at += 6;
                }
            }
        }

        pass.end();
        device.queue.submit([encoder.finish()]);
    }

    function twoDImage(id, width, height) {
        let sprite = state.sprites.get(id);
        if (sprite && sprite.width === width && sprite.height === height) return sprite;
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        // kept in the page's own memory: these outlive a lost device
        sprite = { canvas, ctx: canvas.getContext("2d", { willReadFrequently: true }), width, height };
        state.sprites.set(id, sprite);
        return sprite;
    }

    function blend2d(ctx, op) {
        ctx.globalCompositeOperation = op === 10 ? "copy" : "source-over";
    }

    function twoFrame(frame) {
        const ctx = state.two;
        const uploads = get(frame, "uploads", "Uploads") || [];
        for (const u of uploads) {
            const id = get(u, "id", "Id");
            const width = get(u, "width", "Width");
            const height = get(u, "height", "Height");
            const sprite = twoDImage(id, width, height);
            const rgba = decode(get(u, "rgba", "Rgba"));
            const x = get(u, "x", "X");
            const y = get(u, "y", "Y");
            const w = get(u, "w", "W");
            const h = get(u, "h", "H");
            if (w > 0 && h > 0) {
                sprite.ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer.slice(0)), w, h), x, y);
            }
        }

        const fallback = get(frame, "screenFallback", "ScreenFallback");
        const screen = state.sprites.get(0);
        if (fallback && screen) {
            ctx.globalCompositeOperation = "copy";
            ctx.drawImage(screen.canvas, 0, 0, state.width, state.height);
            return;
        }

        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = "#101018";
        ctx.fillRect(0, 0, state.width, state.height);
        for (const draw of (get(frame, "draws", "Draws") || [])) {
            const src = state.sprites.get(get(draw, "src", "Src"));
            if (!src) continue;
            const x0 = Math.max(0, get(draw, "clipX0", "ClipX0"));
            const y0 = Math.max(0, get(draw, "clipY0", "ClipY0"));
            const x1 = Math.min(state.width, get(draw, "clipX1", "ClipX1"));
            const y1 = Math.min(state.height, get(draw, "clipY1", "ClipY1"));
            if (x1 <= x0 || y1 <= y0) continue;
            ctx.save();
            ctx.beginPath();
            ctx.rect(x0, y0, x1 - x0, y1 - y0);
            ctx.clip();
            blend2d(ctx, get(draw, "op", "Op"));
            ctx.drawImage(
                src.canvas,
                get(draw, "srcX", "SrcX"), get(draw, "srcY", "SrcY"),
                get(draw, "dstW", "DstW"), get(draw, "dstH", "DstH"),
                get(draw, "dstX", "DstX"), get(draw, "dstY", "DstY"),
                get(draw, "dstW", "DstW"), get(draw, "dstH", "DstH"));
            ctx.restore();
        }
    }

    function frame(frameData) {
        const started = performance.now();
        state.frames++;
        state.lastFrame = frameData;
        const ups = get(frameData, "uploads", "Uploads") || [];
        state.uploads += ups.length;
        for (const u of ups) state.bytes += decode(get(u, "rgba", "Rgba")).length;
        state.draws += (get(frameData, "draws", "Draws") || []).length;
        try {
            if (state.gpu) gpuFrame(frameData);
            else { if (!state.two) ensureFallback(); twoFrame(frameData); }
        } catch (error) {
            state.lastError = String(error);
            console.error("draw9 frame failed", error);
            if (state.gpu) {
                // Device died mid-frame: switch to the 2D overlay and
                // replay this frame there instead of staying black.
                state.gpu = false;
                ensureFallback();
                try { twoFrame(frameData); } catch { /* keep first error */ }
            }
        }
        state.frameMs = performance.now() - started;
        if (state.frames === 1) window.dispatchEvent(new Event("draw9first"));
    }

    function stats() {
        return {
            gpu: state.gpu,
            frames: state.frames,
            uploads: state.uploads,
            draws: state.draws,
            bytes: state.bytes,
            lastError: state.lastError,
            frameMs: state.frameMs || 0,
        };
    }

    function dispose() {
        for (const image of state.images.values()) image.texture && image.texture.destroy();
        if (state.quadBuffer) { state.quadBuffer.destroy(); state.quadBuffer = null; }
        if (state.vertexBuffer) { state.vertexBuffer.destroy(); state.vertexBuffer = null; state.vertexBufferSize = 0; }
        state.images.clear();
        state.sprites.clear();
        state.device = null;
        state.gpu = false;
        state.two = null;
        if (state.fallback) { state.fallback.remove(); state.fallback = null; }
        state.context = null;
        state.lastFrame = null;
    }

    window.draw9 = window.draw9 || {};
    window.draw9.scrollIntoView = function (canvas) {
        if (canvas && canvas.scrollIntoView)
            canvas.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
    };
    window.draw9.point = function (canvas, x, y) {
        const rect = canvas.getBoundingClientRect();
        const sx = rect.width > 0 ? canvas.width / rect.width : 1;
        const sy = rect.height > 0 ? canvas.height / rect.height : 1;
        return [Math.round(x * sx), Math.round(y * sy)];
    };

    window.draw9gpu = { init, frame, dispose, stats };

    // How wide the game is shown, for its height, in the room there is.
    function shapeFor(roomW, roomH, height, min, max) {
        if (!(roomW > 0 && roomH > 0)) return min;
        return Math.max(min, Math.min(max, Math.round(height * roomW / roomH)));
    }
    let watcher = null;
    window.vaultFrame = {
        shapeFor,
        // Say how the game's loading goes; null once its picture is up.
        loading(text) {
            const box = document.getElementById("vault-loading");
            if (!box) return;
            box.hidden = text === null;
            if (text !== null) document.getElementById("vault-loading-text").textContent = text;
        },
        // Shape the frame to its room, now and whenever that changes, and
        // tell the owner of each change.
        watch(canvas, owner, height, min, max) {
            const frame = canvas.closest(".vault-frame"), room = frame.parentElement;
            let shown = 0;
            const fit = () => {
                const w = shapeFor(room.clientWidth, room.clientHeight, height, min, max);
                if (w === shown) return false;
                shown = w;
                frame.style.setProperty("--vault-w", w);
                return true;
            };
            fit();
            if (watcher) watcher.disconnect();
            watcher = new ResizeObserver(() => {
                if (!room.isConnected) { watcher.disconnect(); return; }
                if (fit()) owner.invokeMethodAsync("OnShape", shown).catch(() => {});
            });
            watcher.observe(room);
            return shown;
        },
    };
})();
