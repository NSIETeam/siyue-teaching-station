"""Verify the references against the official release archive, without extracting it."""
import argparse
import hashlib
import json
import tarfile
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("archive", type=Path)
parser.add_argument("--pack", type=Path, default=Path(__file__).with_name("coordinates-pilot.json"))
args = parser.parse_args()
data = json.loads(args.pack.read_text(encoding="utf-8"))
sources = [s for s in data["sources"] if s["kind"] == "graph"]
if len(sources) != 1:
    parser.error("pass a pack with one graph release")
source = sources[0]
with args.archive.open("rb") as payload:
    if hashlib.file_digest(payload, "sha256").hexdigest() != source["sha256"]:
        parser.error("release SHA-256 mismatch")
version = source["version"]
with tarfile.open(args.archive) as archive:
    manifest = json.load(archive.extractfile(f"v{version}/manifest.json"))
    if manifest["graph_version"] != version:
        parser.error("release version mismatch")
    partitions = {}
    for ref in data["concepts"]:
        subject, stage = partition = ref["subject"], ref["stage"]
        if ref["sourceId"] != source["id"]:
            parser.error(f"unexpected source for {ref['key']}")
        if partition not in partitions:
            with archive.extractfile(f"v{version}/knowledge-points/{subject}/{stage}/nodes.jsonl") as lines:
                partitions[partition] = {item["key"]: item for item in map(json.loads, lines)}
        node = partitions[partition].get(ref["key"])
        if node is None or (node["uid"], node["subject"], node["stage"], node["name"]) != (
            ref["uid"], subject, stage, ref["title"]
        ):
            parser.error(f"unverified node {ref['key']}")
print(f"PASS EduGraph {version}: {len(data['concepts'])} node references verified")
