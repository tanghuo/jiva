"""Export CodeBoarding's real static graph without invoking a language model."""

import hashlib
import json
import logging
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from static_analyzer import StaticAnalyzer
from infra.install import ensure_tools

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s: %(message)s")
source, hashes_path, destination = map(lambda arg: Path(arg).resolve(), sys.argv[1:4])
hashes = json.loads(hashes_path.read_text(encoding="utf-8"))


def relative(file: str) -> str:
    candidate = Path(file)
    if not candidate.is_absolute():
        candidate = source / candidate
    return candidate.resolve().relative_to(source).as_posix()


ensure_tools(languages={"typescript"})
with StaticAnalyzer(source, resident_servers=False) as analyzer:
    result = analyzer.analyze(cache_dir=source.parent / 'cache', skip_cache=True)
    symbols = {}
    edges = []
    for graph in result.available_cfgs().values():
        names = {}
        for name, node in graph.nodes.items():
            file = relative(node.file_path)
            if file not in hashes:
                continue
            key = f"{file}|{name}"
            names[name] = key
            symbols[key] = {"file_path": file, "qualified_name": name, "start_line": node.line_start,
                            "end_line": node.line_end, "type": node.type.name, "callable": node.is_callable()}
        for edge in graph.edges:
            start, end = names.get(edge.get_source()), names.get(edge.get_destination())
            if not start or not end:
                continue
            sites = []
            for site in edge.call_sites:
                file = relative(str(site.get("file", symbols[start]["file_path"])))
                if file in hashes:
                    sites.append({"file": file, "line": site["line"], "column": site.get("column", 1)})
            edges.append({"source": start, "target": end, "call_sites": sites, "kind": "call"})
    analyzed = [relative(file) for file in result.get_all_source_files()]

engine = Path(__file__).resolve().parent.parent / "demos/research/codeboarding"
revision = subprocess.check_output(["git", "-C", str(engine), "rev-parse", "HEAD"], text=True).strip()
payload = {"metadata": {"engine": "CodeBoarding StaticAnalyzer", "engine_revision": revision,
                         "generated_at": datetime.now(timezone.utc).isoformat(), "runtime_observed": False,
                         "description_source": "Jiva source-reviewed annotations; no LLM pipeline invoked"},
           "files": hashes, "analyzed_files": sorted(set(analyzed)), "methods_index": symbols, "edges": edges}
destination.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
print(f"Exported {len(symbols)} symbols and {len(edges)} call edges")
