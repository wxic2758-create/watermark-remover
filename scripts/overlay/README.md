# Local overlay segmentation
This site's original small CNN learns synthetic stroke masks over site assets and optional additional backgrounds in train.py. No customer images. Trained with PyTorch on Apple MPS, Python 3.12, Pillow, NumPy and macOS system fonts. Weights are embedded in the static WASM file. No Python runtime or remote inference is used by the site.
To retrain from repository root, set OUT to a scratch directory, set OVERLAY_BACKGROUNDS to a directory of clean WebP images (this release used five house, trap, coast, cat and dune-wide artwork files from the site portfolio) and run python scripts/overlay/train.py. To compile with clang and wasm-ld run the following commands in that environment.

    python -c "import numpy as np;print(','.join(map(str,np.fromfile('$OUT/w.bin','f').tolist())))" > "$OUT/weights.inc"
    clang --target=wasm32 -O3 -ffast-math -msimd128 -fno-builtin -I"$OUT" -c scripts/overlay/model.c -o "$OUT/m.o"
    wasm-ld --no-entry --export=input --export=infer --strip-all "$OUT/m.o" -o public/overlay-v1.wasm

Training is stochastic. Recheck unknown backgrounds, textures, prices and normal text after each training run. This predicts strokes, not authorization or brand identity. Never auto-erase these suggestions. Unsupported SIMD or worker failures must leave manual repair and the independent text detector available.

## Low-light fallback
Run shadow.py with the same backgrounds and compiler steps in a separate OUT directory, targeting public/shadow-v1.wasm. This model learns dark, translucent synthetic strokes over grain and compressed shadows. The deployed checkpoint is from approximately 23.5k steps (weights are saved every 500 steps). Validate intermediate checkpoints as well as the last one. The worker downloads this model only for images with substantial shadows and no standalone prediction. It combines original and mirrored exposure-amplified views. Check the resulting selection and exported PNG against low-key originals with and without text, including headsets, shoreline silhouettes and isolated hardware. An unavailable secondary model must not discard primary suggestions.

## Local residual correction
Use restore.py with the same setup in a separate OUT directory (36,000 steps). Compile restore.c with that directory's weights instead of model.c, targeting public/restore-v1.wasm. This head predicts stroke scores and signed color differences relative to the input. The worker log-encodes its two views to keep dark shades distinguishable. Only a single already-detected dark line on an opaque crop qualifies. Faint new pixels use bounded corrections, and unsupported or slow clients keep the initial proposal. Check the complete exported file against the reviewed mask, including high-resolution and odd-sized inputs. Do not serialize the per-photo hints with saved selections.
