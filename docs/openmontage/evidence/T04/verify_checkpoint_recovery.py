#!/usr/bin/env python3
"""T04 verification: OpenMontage checkpoint, history, recovery and events.

Run with the OpenMontage engine venv Python and an isolated
OPENMONTAGE_PROJECTS_DIR. Uses the synthetic research_brief fixture from T03.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path
from typing import Any


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine-repo", required=True)
    parser.add_argument(
        "--fixture",
        default=str(Path(__file__).resolve().parent.parent / "T03" / "sample" / "research_brief.json"),
    )
    parser.add_argument("--project-id", default="t04-poc")
    args = parser.parse_args()

    projects_env = os.environ.get("OPENMONTAGE_PROJECTS_DIR")
    if not projects_env:
        raise SystemExit("OPENMONTAGE_PROJECTS_DIR must be set for an isolated T04 run")
    projects_dir = Path(projects_env)

    engine_repo = Path(args.engine_repo).resolve()
    sys.path.insert(0, str(engine_repo))
    os.chdir(engine_repo)

    from lib import checkpoint as cp
    from lib import events
    from lib import paths
    from schemas.artifacts import list_schemas, load_schema, validate_artifact

    report: dict[str, Any] = {"projectId": args.project_id, "checks": []}

    def check(name: str, condition: bool, detail: Any = None) -> None:
        if not condition:
            raise AssertionError(f"CHECK FAILED: {name}: {detail!r}")
        entry: dict[str, Any] = {"name": name, "ok": True}
        if detail is not None:
            entry["detail"] = detail
        report["checks"].append(entry)

    check(
        "OPENMONTAGE_PROJECTS_DIR honored",
        paths.PROJECTS_DIR == projects_dir,
        {"projectsDirMatchesEnv": paths.PROJECTS_DIR == projects_dir},
    )

    fixture_path = Path(args.fixture)
    research_brief = json.loads(fixture_path.read_text(encoding="utf-8"))
    validate_artifact("research_brief", research_brief)
    check(
        "research_brief fixture validates",
        True,
        {
            "fixture": fixture_path.name,
            "sources": len(research_brief["sources"]),
            "data_points": len(research_brief["data_points"]),
        },
    )

    marker_fields = [
        "version", "created_at", "project_id", "title", "pipeline_type",
    ]
    existing_project = projects_dir / args.project_id
    if existing_project.exists():
        shutil.rmtree(existing_project)
    project_dir = cp.init_project(
        args.project_id,
        title="T04 Checkpoint Recovery PoC",
        pipeline_type="animated-explainer",
    )
    if project_dir != projects_dir / args.project_id:
        # init_project returns the base-relative path; normalize for comparison.
        project_dir = projects_dir / args.project_id
    check(
        "project initialized under isolated PROJECTS_DIR",
        project_dir == projects_dir / args.project_id and project_dir.is_dir(),
        {"project": args.project_id},
    )
    expected_subdirs = [
        "artifacts", "assets/images", "assets/video", "assets/audio",
        "assets/music", "renders",
    ]
    missing_subdirs = [s for s in expected_subdirs if not (project_dir / s).is_dir()]
    check("canonical project subdirectories exist", not missing_subdirs, {"missing": missing_subdirs})

    marker = json.loads((project_dir / "project.json").read_text(encoding="utf-8"))
    check(
        "project marker fields and version",
        all(k in marker for k in marker_fields) and marker["version"] == "1.0",
        {"fields": sorted(marker.keys()), "version": marker["version"]},
    )

    stages = cp.get_pipeline_stages("animated-explainer")
    report["pipelineStages"] = stages
    check("pipeline stage order loaded", len(stages) >= 2 and stages[0] == "research", {"stages": stages})
    check("initial next stage is research", cp.get_next_stage(projects_dir, args.project_id, "animated-explainer") == "research")

    # in_progress heartbeat
    live_path = cp.write_checkpoint(
        projects_dir,
        args.project_id,
        "research",
        "in_progress",
        {},
        pipeline_type="animated-explainer",
    )
    live_doc = json.loads(live_path.read_text(encoding="utf-8"))
    check(
        "in_progress heartbeat written with default fields",
        live_path.exists()
        and live_doc["version"] == "1.0"
        and live_doc["checkpoint_policy"] == "guided"
        and live_doc["human_approval_required"] is False
        and live_doc["human_approved"] is False,
        {"fields": sorted(live_doc.keys()), "status": live_doc["status"]},
    )
    check(
        "in_progress is not counted as completed",
        cp.get_completed_stages(projects_dir, args.project_id, "animated-explainer") == []
        and cp.get_next_stage(projects_dir, args.project_id, "animated-explainer") == "research",
    )

    # completed v1
    path_v1 = cp.write_checkpoint(
        projects_dir,
        args.project_id,
        "research",
        "completed",
        {"research_brief": research_brief},
        pipeline_type="animated-explainer",
        metadata={"revision": 1, "fixture": True},
    )
    doc_v1 = json.loads(path_v1.read_text(encoding="utf-8"))
    check(
        "completed checkpoint written",
        doc_v1["status"] == "completed"
        and doc_v1["metadata"]["revision"] == 1
        and "research_brief" in doc_v1["artifacts"],
        {"fields": sorted(doc_v1.keys())},
    )
    check(
        "completed stages and next stage advance",
        cp.get_completed_stages(projects_dir, args.project_id, "animated-explainer") == ["research"]
        and cp.get_next_stage(projects_dir, args.project_id, "animated-explainer") == stages[1],
        {"nextStage": stages[1]},
    )
    history_dir = project_dir / "history"
    check(
        "in_progress heartbeat was not archived",
        not history_dir.exists() or not list(history_dir.glob("*.json")),
    )

    # completed v2 -> supersede v1 into history
    path_v2 = cp.write_checkpoint(
        projects_dir,
        args.project_id,
        "research",
        "completed",
        {"research_brief": research_brief},
        pipeline_type="animated-explainer",
        metadata={"revision": 2, "fixture": True},
    )
    doc_v2 = json.loads(path_v2.read_text(encoding="utf-8"))
    history_files = sorted(history_dir.glob("checkpoint_research_*.json"))
    check("superseded checkpoint archived to history", len(history_files) == 1, {"historyFiles": len(history_files)})
    archived_doc = json.loads(history_files[0].read_text(encoding="utf-8"))
    read_doc = cp.read_checkpoint(projects_dir, args.project_id, "research")
    check(
        "current checkpoint is v2 and history preserves v1",
        doc_v2["metadata"]["revision"] == 2
        and archived_doc["metadata"]["revision"] == 1
        and read_doc is not None
        and read_doc["metadata"]["revision"] == 2,
        {
            "currentRevision": doc_v2["metadata"]["revision"],
            "historyRevision": archived_doc["metadata"]["revision"],
            "historyFilenamePattern": "checkpoint_research_<sanitized-timestamp>.json",
        },
    )
    check(
        "get_latest_checkpoint returns valid current checkpoint",
        (cp.get_latest_checkpoint(projects_dir, args.project_id) or {}).get("metadata", {}).get("revision") == 2,
    )

    # prerequisite gate: skipping proposal must raise
    try:
        cp.write_checkpoint(
            projects_dir,
            args.project_id,
            "script",
            "completed",
            {},
            pipeline_type="animated-explainer",
            human_approved=True,
        )
        raise AssertionError("expected PREREQUISITE VIOLATION")
    except cp.CheckpointValidationError as exc:
        check(
            "missing intermediate stage is rejected",
            "PREREQUISITE VIOLATION" in str(exc),
            {"errorType": type(exc).__name__, "mentionsPrerequisite": "PREREQUISITE VIOLATION" in str(exc)},
        )

    # half-write failure: serialize error before os.replace must keep current file intact
    before_bytes = path_v2.read_bytes()
    tmp_path = path_v2.with_suffix(".json.tmp")
    try:
        cp.write_checkpoint(
            projects_dir,
            args.project_id,
            "research",
            "completed",
            {"research_brief": research_brief},
            pipeline_type="animated-explainer",
            metadata={"bad": object()},
        )
        raise AssertionError("expected TypeError for unserializable metadata")
    except TypeError as exc:
        after_doc = cp.read_checkpoint(projects_dir, args.project_id, "research")
        check(
            "mid-write serialization failure leaves current checkpoint intact",
            path_v2.read_bytes() == before_bytes
            and after_doc is not None
            and after_doc["metadata"]["revision"] == 2,
            {
                "errorType": type(exc).__name__,
                "currentFileUnchanged": path_v2.read_bytes() == before_bytes,
                "tmpFileLeftBehind": tmp_path.exists(),
            },
        )
    if tmp_path.exists():
        tmp_path.unlink()

    # Corrupt file behavior in a separate project so t04-poc stays inspectable.
    corrupt_id = f"{args.project_id}-corrupt"
    corrupt_dir = projects_dir / corrupt_id
    if corrupt_dir.exists():
        shutil.rmtree(corrupt_dir)
    corrupt_project = cp.init_project(
        corrupt_id,
        title="T04 Corrupt Recovery PoC",
        pipeline_type="animated-explainer",
    )
    if not corrupt_project.is_dir():
        corrupt_project = corrupt_dir
    valid_cp = cp.write_checkpoint(
        projects_dir,
        corrupt_id,
        "research",
        "completed",
        {"research_brief": research_brief},
        pipeline_type="animated-explainer",
    )
    valid_doc = json.loads(valid_cp.read_text(encoding="utf-8"))
    cp_file = corrupt_project / "checkpoint_research.json"

    # (a) truncated / torn JSON
    cp_file.write_text('{"version": "1.0",', encoding="utf-8")
    try:
        cp.read_checkpoint(projects_dir, corrupt_id, "research")
        raise AssertionError("expected JSONDecodeError")
    except json.JSONDecodeError as exc:
        check(
            "truncated checkpoint JSON fails closed with explicit error",
            True,
            {"errorType": type(exc).__name__},
        )
    try:
        cp.get_next_stage(projects_dir, corrupt_id, "animated-explainer")
        raise AssertionError("expected JSONDecodeError from get_next_stage")
    except json.JSONDecodeError as exc:
        check(
            "next-stage calculation fails closed on truncated checkpoint",
            True,
            {"errorType": type(exc).__name__},
        )

    # (b) valid JSON but missing required fields
    cp_file.write_text(json.dumps({"status": "completed"}), encoding="utf-8")
    try:
        cp.validate_checkpoint(json.loads(cp_file.read_text(encoding="utf-8")))
        raise AssertionError("expected CheckpointValidationError")
    except cp.CheckpointValidationError as exc:
        check(
            "structurally invalid checkpoint rejected",
            True,
            {"errorType": type(exc).__name__, "reason": str(exc)[:120]},
        )

    # (c) valid checkpoint shape but invalid canonical artifact payload
    bad_doc = json.loads(json.dumps(valid_doc))
    bad_doc["artifacts"] = {"research_brief": {"topic": "missing required fields"}}
    cp_file.write_text(json.dumps(bad_doc, indent=2), encoding="utf-8")
    try:
        cp.read_checkpoint(projects_dir, corrupt_id, "research")
        raise AssertionError("expected CheckpointValidationError for invalid artifact")
    except cp.CheckpointValidationError as exc:
        check(
            "invalid canonical artifact rejected at checkpoint read",
            "failed schema validation" in str(exc),
            {"errorType": type(exc).__name__, "mentionsArtifactSchema": "failed schema validation" in str(exc)},
        )

    # (d) corrupt project marker is recovered by init_project
    (corrupt_project / "project.json").write_text("{broken", encoding="utf-8")
    cp.init_project(corrupt_id, title="T04 Corrupt Recovery PoC", pipeline_type="animated-explainer")
    recovered_marker = json.loads((corrupt_project / "project.json").read_text(encoding="utf-8"))
    check(
        "corrupt project marker safely re-initialized",
        recovered_marker.get("version") == "1.0"
        and recovered_marker.get("project_id") == corrupt_id
        and recovered_marker.get("pipeline_type") == "animated-explainer",
        {"recoveredFields": sorted(recovered_marker.keys())},
    )

    # Real events
    events_file = project_dir / "events.jsonl"
    events.emit_event(
        project_dir,
        {"tool": "video_compose", "stage": "research", "status": "started", "note": None},
    )
    events.emit_event(project_dir, {"tool": "research_director", "stage": "research", "status": "completed"})
    with open(events_file, "a", encoding="utf-8") as handle:
        handle.write('{"ts": "broken-line"\n')
    real_events = events.read_events(project_dir)
    check(
        "events append with ts and read tolerates malformed line",
        len(real_events) == 2
        and real_events[0]["tool"] == "video_compose"
        and "ts" in real_events[0]
        and "note" not in real_events[0]
        and real_events[1]["status"] == "completed"
        and events.read_events(project_dir, limit=1)[0]["tool"] == "research_director",
        {"eventCount": len(real_events), "keys": sorted(real_events[0].keys())},
    )
    inferred = events.infer_project_dir({"output_path": str(project_dir / "renders" / "out.mp4")})
    outside_tmp = Path(tempfile.gettempdir()) / "openmontage-unrelated" / "out.mp4"
    check(
        "event attribution respects PROJECTS_DIR boundary",
        inferred == project_dir and events.infer_project_dir({"output_path": str(outside_tmp)}) is None,
        {"inferredProject": project_id_name(inferred), "outsideIsNone": events.infer_project_dir({"output_path": str(outside_tmp)}) is None},
    )
    ghost_dir = Path(tempfile.gettempdir()) / "openmontage-ghost-project-t04"
    if ghost_dir.exists():
        shutil.rmtree(ghost_dir)
    events.emit_event(ghost_dir, {"tool": "x"})
    check("emit_event to missing project dir creates nothing", not ghost_dir.exists())

    # Field/version inventory
    cp_schema = json.loads((engine_repo / "schemas" / "checkpoints" / "checkpoint.schema.json").read_text(encoding="utf-8"))
    schema_names = sorted(list_schemas())
    artifact_versions: dict[str, str | None] = {}
    for name in schema_names:
        schema = load_schema(name)
        artifact_versions[name] = (
            schema.get("properties", {}).get("version", {}).get("const")
            if isinstance(schema.get("properties"), dict)
            else None
        )
    report["schema"] = {
        "checkpointSchemaId": cp_schema.get("$id"),
        "checkpointVersionConst": cp_schema["properties"]["version"].get("const"),
        "required": cp_schema.get("required"),
        "properties": sorted(cp_schema["properties"].keys()),
        "statusEnum": cp_schema["properties"]["status"].get("enum"),
        "checkpointPolicyEnum": cp_schema["properties"]["checkpoint_policy"].get("enum"),
        "artifactSchemaCount": len(schema_names),
        "artifactVersionConsts": sorted({v for v in artifact_versions.values() if v is not None}),
        "artifactSchemasWithoutVersionConst": sorted(k for k, v in artifact_versions.items() if v is None),
    }
    report["projectMarkerFields"] = sorted(marker.keys())
    report["checkpointV1Fields"] = sorted(doc_v1.keys())
    report["eventsFile"] = "events.jsonl"
    report["historyDir"] = "history"
    report["result"] = "PASS"
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


def project_id_name(path: Path | None) -> str | None:
    return path.name if path is not None else None


if __name__ == "__main__":
    raise SystemExit(main())
