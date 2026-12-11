"""Prepare the verified offline model and web assets for the Flutter bundle."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

APP = Path(__file__).resolve().parents[1]
ROOT = APP.parent
SITE = APP / "assets" / "site"
MANIFEST = json.loads((ROOT / "bench/model/manifest.json").read_text(encoding="utf-8"))
MODEL_URL = (
    "https://github.com/khaledabdelsame84-create/Tasmea/releases/"
    "download/fc-quran-int8-v1/quran-fastconformer-int8.onnx"
)
ASSETS = (
    "index.html", "manifest.webmanifest", "sw.js",
    "icons/apple-touch-icon-180.png", "icons/icon-192.png", "icons/icon-512.png",
    "icons/icon-maskable-512.png", "offline/recognizer-worker.js",
    "offline/ort/ort.wasm.min.js", "offline/ort/ort-wasm-simd-threaded.mjs",
    "offline/ort/ort-wasm-simd-threaded.wasm", "offline/ort/LICENSE",
    "offline/ort/ThirdPartyNotices.txt",
    *(f"bench/model/{name}" for name in MANIFEST["aux"]),
)
CHUNK_BYTES = 8 * 1024 * 1024


def package(model, staged):
    model_dir = staged / "model"
    model_dir.mkdir()
    digest = hashlib.sha256()
    parts = []
    size = 0
    with model.open("rb") as source:
        for chunk in iter(lambda: source.read(CHUNK_BYTES), b""):
            size += len(chunk)
            if size > MANIFEST["size"]:
                raise ValueError("Unexpected offline model size")
            digest.update(chunk)
            filename = f"part-{len(parts):03d}.bin"
            (model_dir / filename).write_bytes(chunk)
            parts.append(filename)
    if size != MANIFEST["size"] or digest.hexdigest() != MANIFEST["sha256"]:
        raise ValueError("Offline model failed size or SHA-256 verification")

    for relative in ASSETS:
        destination = staged / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / relative, destination)
    (staged / "bundle.json").write_text(
        json.dumps({"assets": ASSETS, "size": size, "parts": parts}), encoding="utf-8"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, help="Use an existing copy of the model")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(dir=SITE.parent) as temp:
        staging_root = Path(temp)
        model = args.model
        if model is None:
            model = staging_root / "model.onnx"
            subprocess.run(
                ["curl", "--fail", "--location", "--retry", "3", "--max-time", "180",
                 "--output", str(model), MODEL_URL],
                check=True,
            )
        staged = staging_root / "site"
        staged.mkdir()
        package(model, staged)
        if SITE.exists():
            shutil.rmtree(SITE)
        staged.rename(SITE)
        print(f"Prepared {MANIFEST['size']:,} verified model bytes and local app assets")


if __name__ == "__main__":
    main()
