"""A version for the page's built files: their names never change, and browsers cache them by URL, so a browser holding
an older studio.js runs it against a newer page. The page asks for them with ?v=<this>, which changes with them."""
import hashlib
from functools import lru_cache
from pathlib import Path

PUBLIC = Path(__file__).with_name("public")
ASSETS = ("frontend/studio.js", "css/studio.css")


def asset_version(public: Path = PUBLIC) -> str:
    """A short hash of the page's script and stylesheet; a file not built yet counts as empty."""
    files = [public / name for name in ASSETS]
    return _hashed(tuple((str(f), f.stat().st_mtime_ns if f.is_file() else 0) for f in files))


@lru_cache(maxsize=16)          # read again only when a file's modification time changes (a new build)
def _hashed(stamps: tuple) -> str:
    digest = hashlib.sha256()
    for path, mtime in stamps:
        digest.update(Path(path).read_bytes() if mtime else b"")
        digest.update(b"\0")
    return digest.hexdigest()[:12]
