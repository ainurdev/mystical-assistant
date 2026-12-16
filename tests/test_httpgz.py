"""maybe_gzip: compress JSON bodies over the threshold for clients that accept it."""
import gzip

from bridge.httpgz import THRESHOLD, maybe_gzip

BIG = b'{"x": "' + b"a" * (64 * 1024) + b'"}'


def test_only_a_big_body_gzips_and_only_when_accepted():
    assert maybe_gzip(b'{"ok": true}', "gzip") == (b'{"ok": true}', False)   # small: passes through
    body, zipped = maybe_gzip(BIG, "gzip, deflate, br")
    assert zipped and len(body) < len(BIG)
    assert gzip.decompress(body) == BIG
    assert maybe_gzip(BIG, "GZip")[1]                                        # case-insensitive
    for accept in ("", None):
        assert maybe_gzip(BIG, accept) == (BIG, False)
    assert not maybe_gzip(b"a" * THRESHOLD, "gzip")[1]                       # the threshold is exclusive
