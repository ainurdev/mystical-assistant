"""Native-transcript fidelity: recover per-turn cost (from usage tokens) and
elapsed (from timestamps), and normalize the model to its short family, so an
adopted VS Code session reports the same metrics as a bridge-run one instead of
$0 / blank / a long model string.
Run: `python tests/test_native_fidelity.py`
"""

import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ["BASE_PATH"] = tempfile.mkdtemp()
os.environ.setdefault("TELEGRAM_BOT_TOKEN", "12345:TESTTOKEN")
os.environ.setdefault("ALLOWED_CHAT_IDS", "555")
os.environ["BRIDGE_DB"] = os.path.join(tempfile.mkdtemp(), "t.db")

from bridge import transcript_jsonl as tj  # noqa: E402


def _write(records):
    path = os.path.join(tempfile.mkdtemp(), "s.jsonl")
    with open(path, "w") as f:
        for r in records:
            f.write(json.dumps(r) + "\n")
    return path


def _turn(records):
    return tj.parse_jsonl(_write(records))["turns"][0]


def _pair(model, usage=None, at=None):
    """One user prompt and the assistant's answer on `model`, with `usage` and timestamps (start, end)."""
    user = {"type": "user", "cwd": "/x", "uuid": "u", "message": {"role": "user", "content": "hi"}}
    msg = {"role": "assistant", "model": model, "content": [{"type": "text", "text": "ok"}]}
    if usage:
        msg["usage"] = {"input_tokens": 0, "output_tokens": 0, "cache_creation_input_tokens": 0,
                        "cache_read_input_tokens": 0, **usage}
    reply = {"type": "assistant", "uuid": "a", "message": msg}
    if at:
        user["timestamp"], reply["timestamp"] = at
    return _turn([user, reply])


def test_cost_is_recovered_from_usage_tokens_cache_included():
    # opus list price 15/Mtok in, 75/Mtok out -> (1000*15 + 500*75)/1e6 = 0.0525
    t = _pair("claude-opus-4-20260101", {"input_tokens": 1000, "output_tokens": 500})
    assert abs(t["cost"] - 0.0525) < 1e-9
    # sonnet cache_write 3.75/Mtok + cache_read 0.30/Mtok = 4.05 for 1M each
    t = _pair("claude-sonnet-4", {"cache_creation_input_tokens": 1_000_000, "cache_read_input_tokens": 1_000_000})
    assert abs(t["cost"] - 4.05) < 1e-6
    assert _pair("claude-opus")["cost"] is None                   # no usage: no cost


def test_model_is_normalized_to_its_family_and_elapsed_read_from_timestamps():
    assert _pair("claude-sonnet-4-6-20260101")["model"] == "sonnet"
    assert _pair("claude-haiku", at=("2026-01-01T00:00:00Z", "2026-01-01T00:00:12Z"))["elapsed"] == 12


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items())
           if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in fns:
        try:
            fn()
            print(f"PASS {fn.__name__}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"FAIL {fn.__name__}: {type(e).__name__}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    raise SystemExit(1 if failed else 0)
