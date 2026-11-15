# RIFE Model (rife.onnx)

The browser-side RIFE frame-interpolation engine (`src/lib/rife.ts`) loads
`public/models/rife.onnx` at runtime via onnxruntime-web's WebGPU execution
provider. The model file is intentionally **not** committed to the repo —
RIFE weights are large (~10–170MB depending on the variant) and each team
should pick the export that matches their size/quality budget.

## Getting the model

RIFE does not ship an official ONNX export, so convert from an open PyTorch
implementation and export with `torch.onnx.export`. Community conversions of
RIFE v4 / v4.x (the light variants are best for mobile GPUs) circulate under
names like `rife-v4.onnx`, `rife-anime` etc. — verify the input/output
signature below before dropping one in as `rife.onnx`.

Required ONNX signature (any export matching this works):

```
inputs:
  img0      : float32[1, 3, H, W]   # frame A, RGB, values 0–1
  img1      : float32[1, 3, H, W]   # frame B, RGB, values 0–1
  timestep  : float32[1]            # 0.5 = the in-between frame
outputs:
  (single)  : float32[1, 3, H, W]   # synthesized frame, RGB, 0–1
```

- `H`, `W` must be multiples of **32** (the pipeline pads/crops for you).
- The engine auto-detects input names (`img0`/`x0`/`I0`… variants work).
- Any timestep-taking RIFE export works; fixed-timestep exports (no
  `timestep` input) also run — the engine passes 0.5 on a dummy input if
  the export ignores it.

## Serving

Place the file here:

```
public/models/rife.onnx
```

Nothing else is needed — the app fetches it same-origin. For deployments,
consider adding a `Cache-Control: immutable` header for `/models/rife.onnx`
so phones download it once.

## Size guidance

| Variant | Rough size | Speed on phone GPU |
| --- | --- | --- |
| rife v4 (light / `rife-v4-l`) | ~10 MB | fast, good quality |
| rife v4.x | ~20 MB | slower, better quality |
| rife v3.x full | ~100+ MB | too heavy for mobile WebGPU |

Start with a light v4 export: for 2x interpolation of 1–3s clips the
quality gap is small and the frame rate on mid-range phones is 2–3x higher.
