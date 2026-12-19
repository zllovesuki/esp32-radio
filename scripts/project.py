"""Shared paths and the pinned firmware toolchain; never modifies the shell profile."""
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
IDF_VERSION = "5.5.7"
IDF_REVISION = "90072eb93770b5edeea9fe97456a240fc71645fd"
DSP_REVISION = "3c8ac0fdfec83740b783e200862c8d0c056de0ad"
CODEC_REVISION = "da256e5f462a8e010667d35314a5ba5cdc4a8d9a"
VENDOR = ROOT / ".tools/vendor"
RUST_RELEASE = "1.100.0.0"
RUST_TOOLCHAIN = "esp-radio-1.100"
ESPUP_VERSION = "0.19.0"
ESPUP_SHA256 = "f31411c64dffff4da0f0e23c432b9a5fda48942ff8695b8b21009ceb7007bcc0"
CLANG_FORMAT_VERSION = "23.1.5"


def sdk_root():
    configured = os.environ.get("RADIO_SDK_ROOT")
    if configured:
        return Path(configured).expanduser().resolve()
    # Older SDKs and their last working images remain usable for recovery.
    return ROOT / ".tools" / f"sdk-{IDF_VERSION}"


def build_dir():
    return sdk_root() / "rust-radio-build"


def verify_checkout(path, revision):
    actual = subprocess.check_output(["git", "-C", str(path), "rev-parse", "HEAD"], text=True).strip()
    if actual != revision:
        raise SystemExit(f"{path.name} revision differs from the pinned version; use a separate checkout")
    changes = subprocess.check_output(["git", "-C", str(path), "status", "--porcelain", "--untracked-files=no"], text=True)
    if changes:
        raise SystemExit(f"{path.name} has tracked modifications; use a clean pinned checkout")


def rust_libclang():
    """Find libclang bundled with the named Xtensa Rust toolchain."""
    compiler = subprocess.run(
        ["rustup", "which", "--toolchain", RUST_TOOLCHAIN, "rustc"],
        capture_output=True, text=True,
    )
    if not compiler.returncode:
        toolchain = Path(compiler.stdout.strip()).parent.parent
        libraries = sorted(toolchain.glob("xtensa-esp32-elf-clang/*/esp-clang/lib/libclang.so"))
        for library in reversed(libraries):
            if library.is_file():
                return library.parent
    raise SystemExit("Xtensa libclang is missing. Run make setup first.")


def idf_environment():
    """Return ESP-IDF's Python and the build environment, including Xtensa libclang."""
    sdk = sdk_root()
    idf = (sdk / "esp-idf").resolve()
    env = os.environ.copy()
    # Let this SDK select its matching compiler, ROM files and Python environment.
    for name in ("IDF_PYTHON_ENV_PATH", "IDF_DEACTIVATE_FILE_PATH", "ESP_ROM_ELF_DIR"):
        env.pop(name, None)
    env.update(IDF_PATH=str(idf), IDF_TOOLS_PATH=str((sdk / "tools").resolve()), IDF_TARGET="esp32s3",
               PIP_CACHE_DIR=str(sdk / "pip-cache"), ESP_IDF_ESPUP_CLANG_SYMLINK="ignore")
    command = [sys.executable, str(idf / "tools/idf_tools.py"), "export", "--format", "key-value"]
    result = subprocess.run(command, env=env, capture_output=True, text=True)
    if result.returncode:
        raise SystemExit("ESP-IDF tools are missing. Run make setup first.\n" + result.stderr.strip())
    for line in result.stdout.splitlines():
        key, _, value = line.partition("=")
        if key == "PATH":
            env[key] = value.replace("$PATH", env["PATH"])
        elif key in ("ESP_ROM_ELF_DIR", "ESP_IDF_VERSION", "IDF_PYTHON_ENV_PATH", "OPENOCD_SCRIPTS"):
            env[key] = value
    python = Path(env.get("IDF_PYTHON_ENV_PATH", "")) / "bin/python"
    if "IDF_PYTHON_ENV_PATH" not in env or not python.is_file() or "ESP_ROM_ELF_DIR" not in env:
        raise SystemExit("ESP-IDF tools are missing. Run make setup first.")
    env["LIBCLANG_PATH"] = str(rust_libclang())
    return python, env
