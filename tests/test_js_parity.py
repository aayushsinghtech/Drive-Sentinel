"""The browser demo runs a JavaScript copy of the pipeline. Feed both versions
the same readings and check they detect exactly the same events."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from drivesentinel.pipeline import Pipeline
from drivesentinel.simulator import Fleet

NODE = shutil.which("node")


@pytest.mark.skipif(NODE is None, reason="Node.js is not installed")
def test_js_pipeline_matches_python():
    fleet = Fleet(16, seed=11, start_ts=1_700_000_000.0)
    readings = [r for _ in range(int(8 * 60 / 0.2)) for r in fleet.step(0.2)]

    pipe = Pipeline()
    expected = [[e.ts, e.vehicle_id, e.rule, e.severity] for r in readings for e in pipe.process(r).events]

    script = Path(__file__).with_name("parity.js")
    result = subprocess.run([NODE, str(script)], input="\n".join(json.dumps(r) for r in readings),
                            capture_output=True, text=True, check=True)
    actual = [json.loads(line) for line in result.stdout.splitlines()]

    assert len(expected) > 50
    assert actual == expected
