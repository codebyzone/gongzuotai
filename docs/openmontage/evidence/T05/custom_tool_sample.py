"""Synthetic offline TTS provider used only by the T05 extension test.

This module lives outside the OpenMontage engine checkout and is registered
through the public ToolRegistry hooks. It writes a real deterministic WAV file
and declares a synthetic cost so the cost/quote plumbing can be verified.
"""

from __future__ import annotations

import math
import struct
import wave
from pathlib import Path
from typing import Any

from tools.base_tool import (
    BaseTool,
    Determinism,
    ResourceProfile,
    RetryPolicy,
    ToolResult,
    ToolRuntime,
    ToolStability,
    ToolTier,
    ToolStatus,
)
from tools.provider_pricing import PriceQuoteRequired

SYNTHETIC_COST_USD = 0.00042


class T05SyntheticTTS(BaseTool):
    name = "t05_synthetic_tts"
    version = "0.1.0"
    tier = ToolTier.VOICE
    stability = ToolStability.BETA
    determinism = Determinism.DETERMINISTIC
    runtime = ToolRuntime.LOCAL
    capability = "tts"
    provider = "t05_synthetic"
    capabilities = ["text_to_speech", "offline_generation"]
    supports = {
        "offline": True,
        "native_audio": True,
        "multilingual": False,
    }
    best_for = ["T05 extension contract verification"]
    not_good_for = ["production narration"]
    input_schema = {
        "type": "object",
        "required": ["text", "output_path"],
        "properties": {
            "text": {"type": "string", "minLength": 1},
            "output_path": {"type": "string"},
        },
    }
    resource_profile = ResourceProfile(
        cpu_cores=1, ram_mb=64, vram_mb=0, disk_mb=10, network_required=False
    )
    retry_policy = RetryPolicy(max_retries=0)
    idempotency_key_fields = ["text"]
    side_effects = ["writes wav file to output_path"]
    user_visible_verification = ["Inspect WAV header and sample count"]

    def get_status(self) -> ToolStatus:
        return ToolStatus.AVAILABLE

    def estimate_cost(self, inputs: dict[str, Any]) -> float:
        return SYNTHETIC_COST_USD

    def estimate_runtime(self, inputs: dict[str, Any]) -> float:
        return 0.05

    def execute(self, inputs: dict[str, Any]) -> ToolResult:
        text = str(inputs.get("text") or "")
        output_path = inputs.get("output_path")
        if not text or not output_path:
            return ToolResult(success=False, error="text and output_path are required")

        dest = Path(str(output_path))
        dest.parent.mkdir(parents=True, exist_ok=True)
        sample_rate = 8000
        sample_count = max(80, min(800, len(text) * 4))
        frames = bytearray()
        for index in range(sample_count):
            value = int(8000 * math.sin(2 * math.pi * 440 * index / sample_rate))
            frames.extend(struct.pack("<h", value))
        with wave.open(str(dest), "wb") as handle:
            handle.setnchannels(1)
            handle.setsampwidth(2)
            handle.setframerate(sample_rate)
            handle.writeframes(bytes(frames))

        return ToolResult(
            success=True,
            data={
                "output_path": str(dest),
                "text_length": len(text),
                "sample_rate": sample_rate,
                "sample_count": sample_count,
                "format": "wav",
            },
            artifacts=[str(dest)],
            cost_usd=self.estimate_cost(inputs),
            seed=0,
            model="t05-sine-v1",
        )


class T05QuoteOnlyTool(BaseTool):
    name = "t05_quote_only"
    version = "0.1.0"
    tier = ToolTier.VOICE
    stability = ToolStability.EXPERIMENTAL
    determinism = Determinism.DETERMINISTIC
    runtime = ToolRuntime.LOCAL
    capability = "tts"
    provider = "t05_quote"
    capabilities = ["text_to_speech"]
    best_for = ["T05 quote-required cost contract verification"]
    input_schema = {
        "type": "object",
        "required": ["text"],
        "properties": {"text": {"type": "string"}},
    }

    def get_status(self) -> ToolStatus:
        return ToolStatus.AVAILABLE

    def estimate_cost(self, inputs: dict[str, Any]) -> float:
        raise PriceQuoteRequired("T05 synthetic quote-only provider")

    def execute(self, inputs: dict[str, Any]) -> ToolResult:
        return ToolResult(success=False, error="quote-only tool must not execute")
