"""Download pinned public MediaPipe and MiniFASNet liveness assets with TLS + SHA-256 verification.

Run from the repository root: .venv/bin/python app/backend/scripts/setup_face_assets.py
The frontend and backend use the same FaceLandmarker model (float16, version 1).
Anti-spoofing uses MiniFASNetV2 (scale 2.7) and MiniFASNetV1SE (scale 4.0) ONNX weights.
"""
import hashlib
import io
import json
from pathlib import Path
import ssl
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parents[3]
VISION_VERSION = "1.2.0"
MODEL_URL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
PACKAGE_URL = f"https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-{VISION_VERSION}.tgz"

LIVENESS_MODELS = {
    "MiniFASNetV2.onnx": {
        "url": "https://github.com/yakhyo/face-anti-spoofing/releases/download/weights/MiniFASNetV2.onnx",
        "sha256": "b32929adc2d9c34b9486f8c4c7bc97c1b69bc0ea9befefc380e4faae4e463907",
    },
    "MiniFASNetV1SE.onnx": {
        "url": "https://github.com/yakhyo/face-anti-spoofing/releases/download/weights/MiniFASNetV1SE.onnx",
        "sha256": "ebab7f90c7833fbccd46d3a555410e78d969db5438e169b6524be444862b3676",
    },
}

PARSING_MODELS = {
    "face_parsing_bisenet.onnx": {
        "url": "https://huggingface.co/yakhyo/uniface-weights/resolve/main/parsing_resnet18.onnx",
        "sha256": "e2be78c67f667d59d2ab4a21071b00954824c4c3b329dd92593afd319dd70a16",
    },
}


def download(url):
    try:
        import certifi
        context = ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        context = ssl.create_default_context()
    req = urllib.request.Request(url, headers={"User-Agent": "HRM-Payroll-Setup"})
    with urllib.request.urlopen(req, context=context, timeout=90) as response:
        return response.read()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def ensure_verified_models(target_dir: Path, registry: dict, assets: dict) -> None:
    target_dir.mkdir(parents=True, exist_ok=True)
    for filename, meta in registry.items():
        path = target_dir / filename
        if path.is_file() and sha256_bytes(path.read_bytes()) == meta["sha256"]:
            assets[filename] = meta["sha256"]
            continue
        payload = download(meta["url"])
        digest = sha256_bytes(payload)
        if digest != meta["sha256"]:
            raise RuntimeError(f"Checksum mismatch for {filename}: got {digest}, expected {meta['sha256']}")
        path.write_bytes(payload)
        assets[filename] = digest


def ensure_liveness_models(liveness_dir: Path, assets: dict) -> None:
    ensure_verified_models(liveness_dir, LIVENESS_MODELS, assets)


def main():
    target = ROOT / "app/frontend/vendor/mediapipe"
    model = ROOT / "models/mediapipe/face_landmarker.task"
    liveness_dir = ROOT / "models/liveness"
    parsing_dir = ROOT / "models/parsing"
    target.mkdir(parents=True, exist_ok=True)
    model.parent.mkdir(parents=True, exist_ok=True)
    assets = {}
    with tarfile.open(fileobj=io.BytesIO(download(PACKAGE_URL)), mode="r:gz") as package:
        for member in package.getmembers():
            relative = member.name.removeprefix("package/")
            if relative == "vision_bundle.mjs" or (relative.startswith("wasm/") and relative.endswith((".wasm", ".js"))) or relative == "LICENSE":
                if not member.isfile() or ".." in Path(relative).parts:
                    continue
                content = package.extractfile(member).read()
                path = target / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(content)
                assets[relative] = sha256_bytes(content)
    if not (target / "vision_bundle.mjs").is_file():
        raise RuntimeError("MediaPipe package does not contain vision_bundle.mjs")
    model.write_bytes(download(MODEL_URL))
    assets["face_landmarker.task"] = sha256_bytes(model.read_bytes())
    ensure_liveness_models(liveness_dir, assets)
    ensure_verified_models(parsing_dir, PARSING_MODELS, assets)
    (target / "manifest.json").write_text(json.dumps({"version": VISION_VERSION, "sha256": assets}, indent=2) + "\n")
    print(f"Installed MediaPipe Web {VISION_VERSION} + MiniFASNet liveness: {len(assets)} assets; face_landmarker {model.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
