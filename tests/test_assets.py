"""The page's script and stylesheet are asked for with ?v=<a hash of them> (assets.py), so a new build is a new URL
and no browser runs a cached script against a newer page."""
import os
from pathlib import Path

from tethysapp.hydrowf_studio.assets import ASSETS, asset_version

TEMPLATE = (Path(__file__).resolve().parent.parent
            / "tethysapp/hydrowf_studio/templates/hydrowf_studio/index.html").read_text()


def built(public, script="js", style="css"):
    for name, text in zip(ASSETS, (script, style)):
        path = public / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        os.utime(path, ns=(1, path.stat().st_mtime_ns + 1))      # a rebuild in the same clock tick still counts


def test_the_version_changes_when_either_file_does_and_only_then(tmp_path):
    built(tmp_path)
    first = asset_version(tmp_path)
    assert asset_version(tmp_path) == first and len(first) == 12
    built(tmp_path, script="js 2")
    second = asset_version(tmp_path)
    built(tmp_path, script="js 2", style="css 2")
    assert len({first, second, asset_version(tmp_path)}) == 3


def test_a_folder_not_built_yet_still_gives_a_version(tmp_path):
    assert len(asset_version(tmp_path)) == 12


def test_the_page_asks_for_both_files_with_the_version():
    for name in ASSETS:
        assert f"public:'{name}' %}}?v={{{{ asset_version }}}}\"" in TEMPLATE
