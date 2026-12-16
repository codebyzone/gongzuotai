#!/usr/bin/env python3
"""T05 verification: provider extension contract and local renderer runtimes.

Runs with the OpenMontage engine venv Python against an isolated POC
directory. It does not modify the engine checkout or call any paid API.
"""

from __future__ import annotations

import argparse
import glob
import importlib
import inspect
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine-repo", required=True)
    parser.add_argument("--poc-dir", required=True)
    parser.add_argument(
        "--sample-tool",
        default=str(Path(__file__).resolve().with_name("custom_tool_sample.py")),
    )
    parser.add_argument(
        "--report",
        default=str(Path(__file__).resolve().with_name("verify-report.json")),
    )
    args = parser.parse_args()

    projects_env = os.environ.get("OPENMONTAGE_PROJECTS_DIR")
    if not projects_env:
        raise SystemExit("OPENMONTAGE_PROJECTS_DIR must be set for an isolated T05 run")
    projects_dir = Path(projects_env).resolve()
    engine_repo = Path(args.engine_repo).resolve()
    poc_dir = Path(args.poc_dir).resolve()
    poc_dir.mkdir(parents=True, exist_ok=True)

    os.chdir(engine_repo)
    sys.path.insert(0, str(engine_repo))

    from tools.audio.tts_selector import TTSSelector
    from tools.base_tool import BaseTool
    from tools.provider_pricing import PriceQuoteRequired
    from tools.tool_registry import ToolRegistry, registry as global_registry

    report: dict[str, Any] = {
        "task": "T05",
        "date": "2026-12-15",
        "checks": [],
    }

    def check(name: str, condition: bool, detail: Any = None) -> None:
        if not condition:
            raise AssertionError(f"CHECK FAILED: {name}: {detail!r}")
        entry: dict[str, Any] = {"name": name, "ok": True}
        if detail is not None:
            entry["detail"] = detail
        report["checks"].append(entry)

    # ------------------------------------------------------------------
    # 1. Built-in registry discovery and renderer availability
    # ------------------------------------------------------------------
    started = time.time()
    builtins = ToolRegistry()
    discovered = builtins.discover("tools")
    discovery_seconds = round(time.time() - started, 2)
    check(
        "built-in tool registry discovers upstream tools",
        len(discovered) >= 100
        and builtins.get("video_compose") is not None
        and builtins.get("hyperframes_compose") is not None
        and builtins.get("tts_selector") is not None,
        {
            "discoveredCount": len(discovered),
            "seconds": discovery_seconds,
            "hasVideoCompose": builtins.get("video_compose") is not None,
            "hasHyperframesCompose": builtins.get("hyperframes_compose") is not None,
            "hasTtsSelector": builtins.get("tts_selector") is not None,
        },
    )
    report["registry"] = {
        "discoveredCount": len(discovered),
        "hasRegister": hasattr(builtins, "register"),
        "hasRegisterModule": hasattr(builtins, "register_module"),
        "discoverSignature": str(inspect.signature(ToolRegistry.discover)),
        "hasEntryPointLoader": "entry_point" in inspect.getsource(ToolRegistry.discover),
    }

    # ------------------------------------------------------------------
    # 2. External custom tool package under isolated POC
    # ------------------------------------------------------------------
    ext_root = poc_dir / "ext_pkg"
    ext_pkg = ext_root / "openmontage_t05_ext"
    if ext_pkg.exists():
        shutil.rmtree(ext_pkg)
    ext_pkg.mkdir(parents=True)
    (ext_pkg / "__init__.py").write_text("", encoding="utf-8")
    shutil.copyfile(args.sample_tool, ext_pkg / "synthetic.py")
    sys.path.insert(0, str(ext_root))
    custom_module = importlib.import_module("openmontage_t05_ext.synthetic")

    check(
        "external module is not auto-discovered by default tools discovery",
        "t05_synthetic_tts" not in builtins.list_all()
        and "t05_synthetic_tts" not in ToolRegistry().discover("tools"),
        {"customInBuiltinRegistry": "t05_synthetic_tts" in builtins.list_all()},
    )

    # 2a. Programmatic register_module on an existing registry
    registered = builtins.register_module(custom_module)
    registered_tool = builtins.get("t05_synthetic_tts")
    check(
        "register_module registers minimal custom tools",
        set(registered) == {"t05_synthetic_tts", "t05_quote_only"}
        and isinstance(registered_tool, BaseTool)
        and registered_tool.__class__.__name__ == "T05SyntheticTTS",
        {"registered": sorted(registered)},
    )
    check(
        "registered custom tool is retrievable and listed",
        isinstance(builtins.get("t05_synthetic_tts"), BaseTool)
        and "t05_synthetic_tts" in builtins.list_all()
        and "t05_synthetic_tts" in builtins.support_envelope()
        and any(
            entry.get("name") == "t05_synthetic_tts"
            for entry in builtins.provider_menu().get("tts", {}).get("available", [])
        ),
        {
            "listed": "t05_synthetic_tts" in builtins.list_all(),
            "inSupportEnvelope": "t05_synthetic_tts" in builtins.support_envelope(),
            "inProviderMenu": any(
                entry.get("name") == "t05_synthetic_tts"
                for entry in builtins.provider_menu().get("tts", {}).get("available", [])
            ),
        },
    )

    # 2b. register(instance) on a fresh registry
    direct_registry = ToolRegistry()
    direct_registry.register(custom_module.T05SyntheticTTS())
    check(
        "register accepts a tool instance directly",
        direct_registry.get("t05_synthetic_tts") is not None
        and direct_registry.list_all() == ["t05_synthetic_tts"],
    )

    # 2c. discover(package_name=...) against an importable external package
    ext_registry = ToolRegistry()
    ext_discovered = ext_registry.discover("openmontage_t05_ext")
    check(
        "discover(package_name=...) loads an external package tree",
        set(ext_discovered) == {"t05_synthetic_tts", "t05_quote_only"}
        and ext_registry.get("t05_synthetic_tts") is not None,
        {"discovered": sorted(ext_discovered)},
    )

    # ------------------------------------------------------------------
    # 3. Parameter, cost and quote declarations
    # ------------------------------------------------------------------
    custom_tool = custom_module.T05SyntheticTTS()
    info = custom_tool.get_info()
    check(
        "custom tool exposes full contract metadata",
        info["name"] == "t05_synthetic_tts"
        and info["capability"] == "tts"
        and info["provider"] == "t05_synthetic"
        and info["input_schema"].get("required") == ["text", "output_path"]
        and set(info["input_schema"].get("properties", {})) == {"text", "output_path"}
        and info["status"] == "available"
        and info["module_path"] == "openmontage_t05_ext.synthetic",
        {
            "name": info["name"],
            "capability": info["capability"],
            "provider": info["provider"],
            "modulePath": info["module_path"],
            "required": info["input_schema"].get("required"),
            "properties": sorted(info["input_schema"].get("properties", {})),
            "tier": info["tier"],
            "stability": info["stability"],
            "determinism": info["determinism"],
            "runtime": info["runtime"],
        },
    )
    dry = custom_tool.dry_run({"text": "dry run"})
    check(
        "custom tool declares estimated cost through dry_run",
        dry["status"] == "available"
        and dry["estimated_cost_usd"] == 0.00042
        and dry["cost_status"] == "estimated"
        and dry["would_execute"] is True,
        dry,
    )
    quote_tool = custom_module.T05QuoteOnlyTool()
    quote_dry = quote_tool.dry_run({"text": "quote"})
    check(
        "PriceQuoteRequired surfaces as quote_required cost status",
        quote_dry["cost_status"] == "quote_required"
        and quote_dry["estimated_cost_usd"] is None
        and "quote-only" in (quote_dry.get("quote_reason") or ""),
        quote_dry,
    )

    # ------------------------------------------------------------------
    # 4. Real execution + instrumentation + events
    # ------------------------------------------------------------------
    project_dir = projects_dir / "t05-extension"
    if project_dir.exists():
        shutil.rmtree(project_dir)
    renders_dir = project_dir / "renders"
    renders_dir.mkdir(parents=True)
    direct_output = renders_dir / "t05-direct.wav"
    result = custom_tool.execute(
        {
            "text": "T05 synthetic offline voice contract test.",
            "output_path": str(direct_output),
        }
    )
    wav_bytes = direct_output.read_bytes() if direct_output.exists() else b""
    check(
        "custom tool executes and writes a real WAV artifact",
        result.success
        and direct_output.is_file()
        and wav_bytes[:4] == b"RIFF"
        and wav_bytes[8:12] == b"WAVE"
        and len(wav_bytes) > 44
        and result.artifacts == [str(direct_output)]
        and result.cost_usd == 0.00042
        and result.model == "t05-sine-v1"
        and result.data.get("sample_count") == len("T05 synthetic offline voice contract test.") * 4,
        {
            "outputExists": direct_output.is_file(),
            "bytes": len(wav_bytes),
            "riffHeader": wav_bytes[:4] == b"RIFF",
            "waveHeader": wav_bytes[8:12] == b"WAVE",
            "costUsd": result.cost_usd,
            "model": result.model,
            "artifacts": [Path(a).name for a in result.artifacts],
            "sampleCount": result.data.get("sample_count"),
        },
    )
    missing = custom_tool.execute({"text": "missing output"})
    check(
        "custom tool returns structured failure for missing parameters",
        missing.success is False and "required" in (missing.error or ""),
        {"success": missing.success, "error": missing.error},
    )

    from lib.events import read_events

    events = read_events(project_dir)
    finish_events = [
        e for e in events
        if e.get("tool") == "t05_synthetic_tts" and e.get("event") == "finish"
    ]
    check(
        "BaseTool execute instrumentation writes events with cost",
        bool(finish_events)
        and finish_events[0].get("success") is True
        and finish_events[0].get("cost_usd") == 0.00042
        and any(e.get("event") == "start" for e in events if e.get("tool") == "t05_synthetic_tts"),
        {
            "eventCount": len(events),
            "tools": sorted({e.get("tool") for e in events}),
            "finishCostUsd": finish_events[0].get("cost_usd") if finish_events else None,
        },
    )

    # ------------------------------------------------------------------
    # 5. Selector auto-discovers custom provider from global registry
    # ------------------------------------------------------------------
    global_registry.clear()
    global_registry._discovered_packages.add("tools")
    global_registry.register_module(custom_module)
    selector = TTSSelector()
    provider_names = sorted(t.name for t in selector._providers())
    selector_output = renders_dir / "t05-selector.wav"
    selector_result = selector.execute(
        {
            "preferred_tool": "t05_synthetic_tts",
            "text": "selector routed custom provider",
            "output_path": str(selector_output),
        }
    )
    check(
        "selector auto-discovers custom provider by capability",
        provider_names == ["t05_quote_only", "t05_synthetic_tts"]
        and selector.get_status().value == "available"
        and selector.fallback_tools == ["t05_quote_only", "t05_synthetic_tts"],
        {
            "providers": provider_names,
            "selectorStatus": selector.get_status().value,
            "fallbackTools": selector.fallback_tools,
        },
    )
    check(
        "selector routes to and executes preferred custom provider",
        selector_result.success
        and selector_result.data.get("selected_tool") == "t05_synthetic_tts"
        and selector_result.data.get("selected_provider") == "t05_synthetic"
        and selector_result.artifacts == [str(selector_output)]
        and selector_output.is_file()
        and selector_result.cost_usd == 0.00042,
        {
            "success": selector_result.success,
            "selectedTool": selector_result.data.get("selected_tool"),
            "selectedProvider": selector_result.data.get("selected_provider"),
            "costUsd": selector_result.cost_usd,
            "outputExists": selector_output.is_file(),
            "hasSelectionReason": bool(selector_result.data.get("selection_reason")),
        },
    )
    selector_events = read_events(project_dir)
    check(
        "selector and provider events are both recorded with depth",
        any(
            e.get("tool") == "tts_selector" and e.get("event") == "finish"
            for e in selector_events
        )
        and any(
            e.get("tool") == "t05_synthetic_tts"
            and e.get("event") == "finish"
            and e.get("depth") == 1
            for e in selector_events
        ),
        {
            "selectorEvents": sorted(
                {e.get("event") for e in selector_events if e.get("tool") == "tts_selector"}
            ),
            "providerDepthSeen": sorted(
                {
                    e.get("depth")
                    for e in selector_events
                    if e.get("tool") == "t05_synthetic_tts" and e.get("event") == "finish"
                },
                key=lambda v: -1 if v is None else v,
            ),
        },
    )

    # ------------------------------------------------------------------
    # 6. Provider contracts / pricing surface inventory
    # ------------------------------------------------------------------
    contracts_dir = engine_repo / "tools" / "provider_contracts"
    json_contracts = sorted(p.name for p in contracts_dir.glob("*.json"))
    python_contracts = sorted(p.name for p in contracts_dir.glob("*.py"))
    pricing_module = importlib.import_module("tools.provider_pricing")
    pricing_symbols = sorted(
        name
        for name, obj in inspect.getmembers(pricing_module, inspect.isclass)
        if obj.__module__ == pricing_module.__name__
    )
    cost_tracker = importlib.import_module("tools.cost_tracker")
    cost_tracker_methods = [
        name for name in ("estimate", "reserve", "reconcile", "refund", "cost_snapshot")
        if hasattr(cost_tracker.CostTracker, name)
    ]
    report["providerContracts"] = {
        "jsonCatalogs": json_contracts,
        "pythonContractModules": python_contracts,
        "providerPricingSymbols": pricing_symbols,
        "costTrackerMethods": cost_tracker_methods,
        "note": (
            "Provider contracts are JSON catalogs read by specific tool modules, "
            "not a generic external contract loader. Cost is declared per tool via "
            "estimate_cost()/dry_run() and tracked by CostTracker."
        ),
    }
    check(
        "provider contract and pricing surfaces are inventoried",
        len(json_contracts) >= 7
        and not python_contracts
        and pricing_symbols == ["PriceQuoteRequired"]
        and set(cost_tracker_methods) == {"estimate", "reserve", "reconcile", "refund", "cost_snapshot"},
        report["providerContracts"],
    )

    # ------------------------------------------------------------------
    # 7. Real renderer capability detection and execution
    # ------------------------------------------------------------------
    runtime: dict[str, Any] = {}
    render_dir = poc_dir / "renders"
    render_dir.mkdir(parents=True, exist_ok=True)

    video_compose = builtins.get("video_compose")
    vc_info = video_compose.get_info()
    hf_tool = builtins.get("hyperframes_compose")
    hf_info = hf_tool.get_info() if hf_tool is not None else {}
    check(
        "registry reports render engine availability",
        isinstance(vc_info.get("render_engines"), dict)
        and set(vc_info["render_engines"]) == {"ffmpeg", "remotion", "hyperframes"},
        {
            "renderEngines": vc_info.get("render_engines"),
            "remotionNote": (vc_info.get("remotion_note") or "")[:160],
            "hyperframesRuntime": hf_info.get("hyperframes_runtime"),
        },
    )

    ffmpeg_path = shutil.which("ffmpeg")
    ffmpeg_version_proc = subprocess.run(
        [ffmpeg_path, "-version"], capture_output=True, text=True, timeout=30
    ) if ffmpeg_path else None
    ffmpeg_version_text = (ffmpeg_version_proc.stdout or "") if ffmpeg_version_proc else ""
    ffmpeg_out = render_dir / "ffmpeg-t05.mp4"
    if ffmpeg_out.exists():
        ffmpeg_out.unlink()
    ffmpeg_cmd = [
        ffmpeg_path or "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=15",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
        "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-shortest", str(ffmpeg_out),
    ]
    ff_ok = False
    ff_probe: dict[str, Any] = {}
    if ffmpeg_path:
        ff_proc = subprocess.run(ffmpeg_cmd, capture_output=True, text=True, timeout=120)
        ff_ok = ff_proc.returncode == 0 and ffmpeg_out.is_file()
        if ff_ok:
            probe_proc = subprocess.run(
                [
                    "ffprobe", "-v", "error", "-show_entries",
                    "stream=codec_type,codec_name,width,height,duration",
                    "-of", "json", str(ffmpeg_out),
                ],
                capture_output=True, text=True, timeout=30,
            )
            if probe_proc.returncode == 0:
                ff_probe = json.loads(probe_proc.stdout or "{}")
    check(
        "FFmpeg actually encodes a video+audio sample",
        ff_ok
        and any(s.get("codec_name") == "h264" for s in ff_probe.get("streams", []))
        and any(s.get("codec_name") == "aac" for s in ff_probe.get("streams", [])),
        {"outputBytes": ffmpeg_out.stat().st_size if ffmpeg_out.is_file() else 0,
         "streams": ff_probe.get("streams")},
    )
    runtime["ffmpeg"] = {
        "available": bool(ffmpeg_path),
        "version": ffmpeg_version_text.splitlines()[0] if ffmpeg_version_text else None,
        "gplFlag": "--enable-gpl" in ffmpeg_version_text,
        "version3Flag": "--enable-version3" in ffmpeg_version_text,
        "licenseNote": (
            "Local build enables GPL/version3 (GPLv3-style obligations); "
            "redistribution requires GPL compliance review."
        ),
        "sampleEncode": {
            "success": ff_ok,
            "bytes": ffmpeg_out.stat().st_size if ffmpeg_out.is_file() else 0,
            "streams": ff_probe.get("streams"),
        },
    }

    composer = engine_repo / "remotion-composer"
    remotion_pkg_path = composer / "node_modules" / "remotion" / "package.json"
    remotion_pkg = json.loads(remotion_pkg_path.read_text(encoding="utf-8")) if remotion_pkg_path.is_file() else {}
    engine_nodes = sorted((engine_repo.parent / "node").glob("node-*/node.exe"))
    node_exe = engine_nodes[-1] if engine_nodes else shutil.which("node")
    node_version_proc = subprocess.run(
        [str(node_exe), "--version"], capture_output=True, text=True, timeout=20
    ) if node_exe else None
    remotion_cli = composer / "node_modules" / "@remotion" / "cli" / "remotion-cli.js"

    browser_candidates: list[Path] = []
    env_browser = os.environ.get("REMOTION_BROWSER_EXECUTABLE")
    if env_browser:
        browser_candidates.append(Path(env_browser))
    browser_candidates.extend(
        Path(p) for p in glob.glob(
            str(Path.home() / "AppData/Local/ms-playwright" / "chromium_headless_shell-*"
                / "chrome-headless-shell-win64" / "chrome-headless-shell.exe")
        )
    )
    for candidate in (
        Path("C:/Program Files/Google/Chrome/Application/chrome.exe"),
        Path("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"),
    ):
        browser_candidates.append(candidate)
    browser_exe = next((p for p in browser_candidates if p.is_file()), None)

    remotion_out = render_dir / "remotion-endtag.mp4"
    if remotion_out.exists():
        remotion_out.unlink()
    remotion_ok = False
    remotion_streams: list[dict[str, Any]] = []
    remotion_error_tail = ""
    remotion_browser_used = False
    if node_exe and remotion_cli.is_file() and browser_exe is not None:
        remotion_browser_used = True
        remotion_cmd = [
            str(node_exe), str(remotion_cli), "render", "src/index.tsx", "EndTag",
            str(remotion_out), "--frames=0-4", "--scale=0.25", "--concurrency=1",
            "--log=error", f"--browser-executable={browser_exe}",
        ]
        try:
            remotion_proc = subprocess.run(
                remotion_cmd, cwd=composer, capture_output=True, text=True,
                timeout=120, encoding="utf-8", errors="replace",
            )
            remotion_ok = remotion_proc.returncode == 0 and remotion_out.is_file()
            remotion_error_tail = ((remotion_proc.stderr or "") + (remotion_proc.stdout or ""))[-500:]
        except subprocess.TimeoutExpired:
            remotion_error_tail = "timeout after 120s"
    if remotion_ok:
        probe = subprocess.run(
            [
                "ffprobe", "-v", "error", "-show_entries",
                "stream=codec_type,codec_name,width,height,nb_frames,duration",
                "-of", "json", str(remotion_out),
            ],
            capture_output=True, text=True, timeout=30,
        )
        if probe.returncode == 0:
            remotion_streams = json.loads(probe.stdout or "{}").get("streams", [])
    check(
        "Remotion composes and renders a short real video",
        remotion_ok
        and any(s.get("codec_name") == "h264" for s in remotion_streams)
        and any(
            s.get("codec_name") == "h264" and s.get("nb_frames") == "5"
            for s in remotion_streams
        ),
        {
            "outputBytes": remotion_out.stat().st_size if remotion_out.is_file() else 0,
            "streams": remotion_streams,
            "browserProvided": remotion_browser_used,
            "errorTail": remotion_error_tail if not remotion_ok else "",
        },
    )
    remotion_license = remotion_pkg.get("license")
    runtime["remotion"] = {
        "available": remotion_ok,
        "packageVersion": remotion_pkg.get("version"),
        "packageLicense": remotion_license,
        "licenseNote": (
            "Remotion uses a special license (README: company license may be "
            "required); not an OSI license. Must be reviewed before commercial "
            "distribution."
        ),
        "composerPresent": (composer / "package.json").is_file(),
        "nodeModulesPresent": (composer / "node_modules").is_dir(),
        "browserNativeDownloadPresent": (
            composer / "node_modules" / ".remotion" / "chrome-headless-shell"
            / "chrome-headless-shell-win64.exe"
        ).is_file(),
        "externalBrowserUsed": remotion_browser_used,
        "sampleRender": {
            "success": remotion_ok,
            "bytes": remotion_out.stat().st_size if remotion_out.is_file() else 0,
            "streams": remotion_streams,
        },
        "engineNodeVersion": (node_version_proc.stdout or "").strip() if node_version_proc else None,
    }

    hf_doctor_data: dict[str, Any] = {}
    hf_doctor_ok = False
    if hf_tool is not None:
        hf_result = hf_tool.execute({"operation": "doctor"})
        hf_doctor_ok = hf_result.success
        data = hf_result.data or {}
        cli_doctor = data.get("cli_doctor") or {}
        hf_doctor_data = {
            "runtimeCheck": data.get("runtime_check"),
            "cliDoctorExitCode": cli_doctor.get("exit_code"),
            "cliDoctorStdoutPrefix": (cli_doctor.get("stdout_tail") or "")[:240],
            "cliDoctorStderrPrefix": (cli_doctor.get("stderr_tail") or "")[:240],
            "error": hf_result.error,
        }
    check(
        "HyperFrames doctor executes through its OpenMontage tool",
        hf_doctor_ok
        and hf_doctor_data.get("runtimeCheck", {}).get("runtime_available") is True
        and hf_doctor_data.get("cliDoctorExitCode") == 0,
        hf_doctor_data,
    )
    npm_exe = shutil.which("npm")
    hf_version_proc = subprocess.run(
        f'"{npm_exe}" view hyperframes name version license --json',
        capture_output=True, text=True, timeout=20, shell=True,
    ) if npm_exe else None
    hf_package_meta: dict[str, Any] = {}
    if hf_version_proc and hf_version_proc.returncode == 0:
        try:
            parsed = json.loads(hf_version_proc.stdout or "{}")
            hf_package_meta = parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            hf_package_meta = {"raw": (hf_version_proc.stdout or "").strip()[:200]}
    runtime["hyperframes"] = {
        "available": hf_doctor_ok,
        "runtimeCheck": hf_info.get("hyperframes_runtime"),
        "doctor": hf_doctor_data,
        "npmMetadata": hf_package_meta,
        "licenseNote": (
            "hyperframes npm package reports Apache-2.0 (from npm view); "
            "CLI is fetched via npx and was already cached/doctor-tested."
        ),
    }
    check(
        "HyperFrames package metadata/license recorded",
        hf_package_meta.get("license") == "Apache-2.0"
        and bool(hf_package_meta.get("version")),
        hf_package_meta,
    )

    report["runtimeCapabilities"] = runtime
    report["licenses"] = {
        "openMontageRepo": "AGPL-3.0 (repo LICENSE header: GNU AFFERO GENERAL PUBLIC LICENSE Version 3)",
        "openMontageSourceHandling": (
            "Must not copy AGPL engine source into the MIT workbench repo; "
            "integration goes through an external engine checkout/process boundary."
        ),
        "ffmpegLocalBuild": "GPL/version3 build flags (see runtimeCapabilities.ffmpeg)",
        "remotion": remotion_license,
        "hyperframes": hf_package_meta.get("license"),
        "node": "MIT (Node.js runtime; engine node binary v22.23.4 and PATH node also available)",
    }

    report["extensionMechanism"] = {
        "supported": [
            "ToolRegistry.register(tool_instance)",
            "ToolRegistry.register_module(module)",
            "ToolRegistry.discover(package_name=...) for importable package trees",
            "selectors auto-discover providers from the global registry by capability",
        ],
        "notSupportedAutomatically": [
            "No entry-point/env/config auto-loader for external tool packages",
            "Default discover() only walks the built-in tools package; external "
            "tools require a private fork/overlay inside tools/ or programmatic "
            "registration in the engine process",
        ],
        "recommendation": (
            "For production provider reuse, prefer a bridge-owned private fork or "
            "an engine-hosted Python process that registers adapter tools via "
            "register_module()/discover() before invoking selectors; do not edit "
            "upstream providers and do not copy AGPL source into the MIT repo."
        ),
    }
    check(
        "extension mechanism classification recorded",
        report["registry"]["hasRegister"]
        and report["registry"]["hasRegisterModule"]
        and not report["registry"]["hasEntryPointLoader"],
        report["extensionMechanism"],
    )

    # ------------------------------------------------------------------
    # Sanitize and write report
    # ------------------------------------------------------------------
    replacements = [
        (str(poc_dir), "<POC>"),
        (str(engine_repo), "<ENGINE_REPO>"),
        (str(engine_repo.parent), "<ENGINE>"),
        (str(projects_dir), "<PROJECTS_DIR>"),
        (str(Path.home()), "<HOME>"),
    ]

    def sanitize(value: Any) -> Any:
        if isinstance(value, str):
            for raw, placeholder in replacements:
                value = value.replace(raw, placeholder)
                value = value.replace(raw.replace("\\", "/"), placeholder)
            return value
        if isinstance(value, list):
            return [sanitize(item) for item in value]
        if isinstance(value, dict):
            return {key: sanitize(item) for key, item in value.items()}
        return value

    final_report = sanitize(report)
    final_report["result"] = "PASS"
    final_report["checkCount"] = len(final_report["checks"])
    report_path = Path(args.report)
    report_path.write_text(json.dumps(final_report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(final_report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
