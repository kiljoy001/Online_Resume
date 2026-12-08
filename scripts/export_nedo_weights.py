#!/usr/bin/env python3
"""Export pretrained NeDO (zhojyu/nedo) 113,574-param PyTorch checkpoint
to a flat little-endian float32 binary for WebGPU compute shader inference."""
import os
import struct
import torch

CKPT = "/tmp/nedo/checkpoints/2026-12-05.pt"
OUT_WWW = "/home/scott/Repo/Online_Resume/OnlineResume/wwwroot/webgpu/nedo_weights.bin"
OUT_DIST = "/home/scott/Repo/Online_Resume/dist/webgpu/nedo_weights.bin"

ORDER = [
    "input_encoder.0.weight",
    "input_encoder.0.bias",
    "input_encoder.2.weight",
    "input_encoder.2.bias",
    "blocks.0.norm1.weight",
    "blocks.0.norm1.bias",
    "blocks.0.projection.weight",
    "blocks.0.projection.bias",
    "blocks.0.norm2.weight",
    "blocks.0.norm2.bias",
    "blocks.0.mlp.0.weight",
    "blocks.0.mlp.0.bias",
    "blocks.0.mlp.2.weight",
    "blocks.0.mlp.2.bias",
    "output_norm.weight",
    "output_norm.bias",
    "direction_head.0.weight",
    "direction_head.0.bias",
    "direction_head.2.weight",
    "direction_head.2.bias",
    "scale_head.0.weight",
    "scale_head.0.bias",
    "scale_head.2.weight",
    "scale_head.2.bias",
]

ckpt = torch.load(CKPT, map_location="cpu", weights_only=False)
sd = ckpt["network"]

buf = bytearray()
offset = 0
for key in ORDER:
    t = sd[key].detach().cpu().float().contiguous()
    raw = t.numpy().tobytes()
    print(f"  {offset:6d} (+{t.numel():5d}): {key} {tuple(t.shape)}")
    buf.extend(raw)
    offset += t.numel()

assert offset == 113574, f"Expected 113574 floats, got {offset}"
for path in (OUT_WWW, OUT_DIST):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(buf)
print(f"Exported {offset} float32 weights ({len(buf)} bytes) to {OUT_WWW}")
