#!/usr/bin/env python3
"""Freeze local rebuttal audits and agent handoffs as portable evidence tables.

Reads existing archives only. No CFD, surrogate or model calls are made.
The original archives are not distributed; analysis/21_revision_evidence.py
reproduces the reported summaries from these extracted tables.
"""
from __future__ import annotations
import argparse
import csv
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HANDOFF_SCOPE = (
    "All 1200 accepted query handoffs in the original 90 agent episodes: "
    "queries 1-32 in 30 open-ended episodes and queries 1-4 in 30 reflection "
    "and 30 planning episodes. The complete reason field is exported verbatim, "
    "including unsuccessful queries; rationales are agent statements, not "
    "independently verified diagnoses. Raw logs and model reasoning streams "
    "are not included."
)


def check_rationale(reason, episode, query):
    """Fail closed on sensitive content; never silently rewrite a recorded note."""
    if not isinstance(reason, str) or not reason.strip():
        raise ValueError(f"Missing decision note: {episode} q{query}")
    forbidden = (
        r"/Users/|/home/|/srv/|/tmp/|/workspace/|/opt/",
        r"(?:https?|s3|ssh)://|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}",
        r"\b(?:api[_-]?key|access[_-]?token|password)\b|\bBearer\s+\S+",
        r"\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]+",
        r"-----BEGIN .*PRIVATE KEY|\b(?:rebuttal|reviewer|advisor|openreview)\b",
        r"^[=+@-]|[\x00-\x08\x0b\x0c\x0e-\x1f]",
    )
    if any(re.search(pattern, reason, re.IGNORECASE) for pattern in forbidden):
        raise ValueError(f"Decision note needs publication review: {episode} q{query}")


def dump_csv(name, rows, lineterminator="\r\n"):
    with (ROOT / "data" / name).open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]), lineterminator=lineterminator)
        writer.writeheader()
        writer.writerows(rows)


def main(archive, handoffs_only=False):
    sources = {}

    def read(path, base=ROOT):
        blob = path.read_bytes()
        sources[str(path.relative_to(base))] = hashlib.sha256(blob).hexdigest()
        return json.loads(blob)

    eps = list(csv.DictReader((ROOT / "data/episodes.csv").open()))
    ev = {(r["episode"], int(float(r["query"]))): r
          for r in csv.DictReader((ROOT / "data/evaluations.csv").open()) if r["kind"] == "online"}
    private = archive / "data/host_pull_2026-09-25/extracted_private/private"
    handoffs = []
    for ep in eps:
        if ep["study"] != "agent":
            continue
        horizon = int(ep["online_queries"])
        for q in range(1, horizon + 1):
            path = private / ep["original_id"] / "handoffs" / f"q{q:02d}.json"
            h = read(path, archive)
            grade = ev[(ep["episode"], q)]
            assert h["episode_id"] == ep["original_id"]
            assert h["query_slot"] == q
            assert grade["wing"] == h["proposed"]["geometry_sha256"]
            reason = h.get("reason", "")
            # Only the public decision rationale is exported, not full reasoning streams.
            check_rationale(reason, ep["episode"], q)
            handoffs.append(dict(episode=ep["episode"], method=ep["method"], task=ep["task"], query=q,
                                 evaluation=grade["evaluation"], wing=grade["wing"], delivered=grade["delivered"],
                                 ld=grade["ld"], reasons=grade["reasons"], handoff_rationale=reason,
                                 source_sha256=sources[str(path.relative_to(archive))]))
    expected = {(ep["episode"], q) for ep in eps if ep["study"] == "agent"
                for q in range(1, int(ep["online_queries"]) + 1)}
    assert len(handoffs) == len(expected) == 1200
    assert {(r["episode"], r["query"]) for r in handoffs} == expected
    release = {
        "date": "2026-12-11", "episodes": 90, "handoffs": len(handoffs),
        "common_query_1_to_4_handoffs": 360,
        "open_ended_query_5_to_32_handoffs": 840,
        "by_method": {method: sum(r["method"] == method for r in handoffs)
                      for method in sorted({r["method"] for r in handoffs})},
        "text_processing": "Verbatim accepted-handoff reason fields; no redactions or paraphrases.",
        "excluded": ["Raw handoff documents", "Workspace files referenced by notes_path",
                     "Model reasoning streams and execution logs", "Internal discussions",
                     "Pilot and resource-follow-up campaigns"],
    }
    dump_csv("agent_handoffs.csv", handoffs, lineterminator="\n")
    if handoffs_only:
        path = ROOT / "data/revision_evidence_provenance.json"
        metadata = json.loads(path.read_text())
        metadata["sources_sha256"].update(sources)
        metadata["agent_handoff_scope"] = HANDOFF_SCOPE
        metadata["agent_handoff_release"] = release
        metadata["extract_sha256"]["agent_handoffs.csv"] = hashlib.sha256(
            (ROOT / "data/agent_handoffs.csv").read_bytes()).hexdigest()
        path.write_text(json.dumps(metadata, indent=2) + "\n")
        print(f"Exported {len(handoffs)} complete decision notes across 90 agent episodes.")
        return

    flow = []
    inventory_path = ROOT / "rebuttal/mesh_forensics_v1/inventory.jsonl"
    blob = inventory_path.read_bytes()
    sources[str(inventory_path.relative_to(ROOT))] = hashlib.sha256(blob).hexdigest()
    for line in blob.splitlines():
        entry = json.loads(line)
        if entry.get("mesh_outcome") not in {"valid", "marginal"}:
            continue
        raw = Path(entry["result_source"]).read_bytes()
        assert hashlib.sha256(raw).hexdigest() == entry["result_sha256"]
        result = json.loads(raw)
        conditions = sorted(result["conditions"], key=lambda c: c["mach"])
        assert [c["mach"] for c in conditions] == [0.7853, 0.8195, 0.853]
        for c in conditions:
            flow.append(dict(evaluation=entry["evaluation"], episode=entry["episode"], kind=entry["kind"],
                             wing=entry["wing"], mach=c["mach"], outcome=c["outcome_class"],
                             reasons=";".join(c.get("reason_codes", [])), result_sha256=entry["result_sha256"]))
    assert len(flow) == 3845 * 3
    dump_csv("accepted_mesh_flow_audit.csv", flow)
    flow_summary = read(ROOT / "rebuttal/three_condition_failure_audit.json")

    mesh = []
    for cohort in (1, 2):
        summary = read(ROOT / f"rebuttal/source_control_expansion_v{cohort}/summary.json")
        for c in summary["cases"]:
            if c["analysis_group"] != "primary":
                continue
            for profile in ["benchmark-spacing", "original-spacing"]:
                m = c[profile]
                mesh.append(dict(cohort=f"source-{cohort}", case=c["case_id"], wing=c["wing"],
                                 source_running_id=c["source_running_id"], random_rank="", profile=profile,
                                 outcome=m["classification"], accepted=m["accepted"],
                                 evidence_sha256=m["evidence_sha256"]))
    combined = read(ROOT / "rebuttal/source_control_expansion_v2/combined_summary.json")
    census = read(ROOT / "rebuttal/mesh_forensics_v1/randomized_census_20261107T190602Z/random_sample_status.json")
    order = read(ROOT / "rebuttal/mesh_forensics_v1/randomized_census_20261107T190602Z/random_order.json")
    manifest = read(ROOT / "rebuttal/mesh_forensics_v1/reproduction_manifest.json")
    # Freeze the completed census, including every recoverable failed geometry.
    selected = census["cases"]
    assert census["population"] == order["population"] == len(selected) == 1913
    assert all(c["upstream"] and c["layers129"] for c in selected)
    expected_wings = {c["wing"] for c in manifest["cases"]
                      if c["group"] == "historical_mesh_failure"}
    assert {c["wing"] for c in selected} == expected_wings
    assert {c["random_rank"] for c in selected} == set(range(1, 1914))
    for c in selected:
        for profile, field in [("upstream-default", "upstream"), ("upstream-layers129", "layers129")]:
            mesh.append(dict(cohort="previously-failed", case=c["case_id"], wing=c["wing"],
                             source_running_id="", random_rank=c["random_rank"], profile=profile,
                             outcome=c[field], accepted=c[field] in {"valid", "marginal"}, evidence_sha256=""))
    assert len(mesh) == 5826
    dump_csv("mesh_validation_checks.csv", mesh)
    recovery = read(ROOT / "rebuttal/audit.json")
    public_recoveries = []
    by_original = {e["original_id"]: e for e in eps}
    for r in recovery["recovery_success_records"]:
        ep = by_original[r["original_id"]]
        public_recoveries.append(dict(episode=ep["episode"], method=ep["method"], task=ep["task"],
                                     query=int(r["decision"].split("q")[-1]), mode=r["mode"], version=r["version"]))
    dump_csv("agent_recoveries.csv", public_recoveries)
    metadata = {
        "date": "2026-11-10", "sources_sha256": sources,
        "flow_scope": flow_summary["scope"], "flow_expected_counts": flow_summary["condition_outcomes"],
        "source_mesh_scope": combined["scope"],
        "failed_mesh_scope": "Complete census of all 1913 distinct failed geometries recoverable from released request categories or raw evaluation records (all 30 prespecified batches). One additional mesh-failure request lacks an archived geometry and cannot be rerun. This is not an unconditional failure-rate sample of arbitrary wings.",
        "failed_mesh_requests_missing_geometry": manifest["requests_missing_geometry"],
        "upstream_meshing_script_sha256": manifest["upstream_script_sha256"],
        "failed_mesh_snapshot_utc": census["updated_at_utc"],
        "failed_mesh_order_algorithm": order["algorithm"],
        "failed_mesh_reporting_rule": census["reporting_rule"],
        "agent_handoff_scope": HANDOFF_SCOPE,
        "agent_handoff_release": release,
        "recovery_scope": "Successful bounded-recovery outcomes from the archived audit; retains every episode in the main results.",
        "extract_sha256": {name: hashlib.sha256((ROOT / "data" / name).read_bytes()).hexdigest()
                           for name in ["agent_handoffs.csv", "accepted_mesh_flow_audit.csv", "mesh_validation_checks.csv", "agent_recoveries.csv"]},
    }
    (ROOT / "data/revision_evidence_provenance.json").write_text(json.dumps(metadata, indent=2) + "\n")
    print(f"Exported {len(handoffs)} handoffs, {len(flow)} condition records, {len(mesh)} mesh checks and {len(public_recoveries)} recoveries.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive-root", type=Path, required=True)
    parser.add_argument("--handoffs-only", action="store_true",
                        help="Update decision notes and their provenance without rebuilding other audits.")
    args = parser.parse_args()
    main(args.archive_root, handoffs_only=args.handoffs_only)
