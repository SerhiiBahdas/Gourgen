# SPDX-License-Identifier: AGPL-3.0-only
"""Rebuild the Apple silicon app from an extracted Gourgen source release."""
from argparse import ArgumentParser
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
from urllib.parse import urlsplit
from urllib.request import urlopen


def verify(path, expected):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    if digest.hexdigest() != expected:
        raise ValueError(f"SHA-256 mismatch for {path.name}")
    return path


def locked_wheel(record, cache):
    target = cache / record["filename"]
    if not target.is_file():
        url = urlsplit(record["url"])
        if url.scheme != "https" or url.hostname != "files.pythonhosted.org":
            raise ValueError(f"Unexpected host for {target.name}")
        temporary = target.with_suffix(".part")
        with urlopen(record["url"], timeout=60) as response, temporary.open("wb") as stream:
            shutil.copyfileobj(response, stream)
        verify(temporary, record["sha256"]).replace(target)
    return verify(target, record["sha256"])


def run(arguments, **options):
    subprocess.run([str(argument) for argument in arguments], check=True, **options)


def build_python(source, work):
    prefix = work / "python"
    objects = work / "cpython-objects"
    objects.mkdir()
    run(["tar", "-xf", source, "-C", work])
    src = work / source.name.removesuffix(".tar.xz")
    env = {**os.environ, "MACOSX_DEPLOYMENT_TARGET": "11.0"}
    run([
        src / "configure", f"--prefix={prefix}", "--enable-shared",
        "--with-openssl=/opt/homebrew/opt/openssl@3", "--with-openssl-rpath=auto",
        "--with-ensurepip=no",
    ], cwd=objects, env=env)
    run(["make", "-j8"], cwd=objects, env=env)
    run(["make", "install"], cwd=objects, env=env)
    return prefix / "bin/python3.12"


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("source_release", type=Path, help="directory containing BUILD-INPUTS.json")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--work", type=Path, required=True, help="a new directory for compilation")
    parser.add_argument("--wheel-cache", type=Path, help="directory for the verified upstream wheels")
    args = parser.parse_args()
    if (platform.system(), platform.machine()) != ("Darwin", "arm64"):
        parser.error("This release targets Apple silicon macOS.")

    source = args.source_release.resolve(strict=True)
    inputs = json.loads((source / "BUILD-INPUTS.json").read_text())
    for record in inputs["archives"]:
        verify(source / record["path"], record["sha256"])
    for name, expected in inputs["homebrew"].items():
        prefix = Path("/opt/homebrew/opt") / name
        if not prefix.exists() or prefix.resolve().name != expected:
            parser.error(f"Use the included Homebrew recipe for {name} {expected}.")

    work = args.work.resolve()
    work.mkdir(parents=True)
    wheel_cache = args.wheel_cache.resolve() if args.wheel_cache else work / "wheels"
    wheel_cache.mkdir(parents=True, exist_ok=True)
    wheels = [locked_wheel(p["wheel"], wheel_cache) for p in inputs["python_packages"] if p["wheel"]]
    python = build_python(source / inputs["cpython"], work)
    environment = work / "venv"
    run([python, "-I", "-m", "venv", "--without-pip", environment])
    interpreter = environment / "bin/python"
    env = {**os.environ, "UV_CACHE_DIR": str(work / "uv-cache")}
    install = ["uv", "--offline", "--no-config", "pip", "install", "--python", interpreter, "--no-index", "--no-deps"]
    run([*install, *wheels], env=env)
    for package in inputs["python_packages"]:
        if not package["wheel"]:
            run([*install, "--no-build-isolation", source / package["source_path"]], env=env)
    run(["uv", "--offline", "--no-config", "pip", "check", "--python", interpreter], env=env)
    # BUILD-INPUTS.json records the upstream URLs. Local installer records can
    # carry the builder's personal filesystem paths into a frozen application.
    for record in environment.glob("lib/python*/site-packages/*.dist-info/direct_url.json"):
        record.unlink()

    project = source / "Gourgen"
    env.update(
        GOURGEN_PYTHON=str(interpreter),
        GOURGEN_BUILD_ROOT=str(work / "packaging"),
        GOURGEN_DIST=str(args.output.resolve()),
        GOURGEN_NOTICES=str(source / "THIRD-PARTY-LICENSES"),
    )
    run(["node", "scripts/build.mjs"], cwd=project, env=env)


if __name__ == "__main__":
    main()
