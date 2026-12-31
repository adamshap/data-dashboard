"""Package only the public FOMC replication files for the staged dashboard."""
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
TOOLS = (
    "fomc_ai.py", "fomc_features.py", "fomc_dictionary.json", "fomc_tone.md",
    "update_fomc_tone.py", "update_fomc_press.py", "update_fomc_statements.py",
    "test_fomc_ai.py", "test_fomc_tone.py", "fed_speeches.py", "update_fed_speeches.py", "test_fed_speeches.py",
)
HISTORIES = ("tone", "statements", "press", "readers", "ai-minutes", "ai-press", "ai-statement", "speeches", "ai-speeches")
README = """# EconHeatmap FOMC Hawk/Dove replication

Extract the entire ZIP. Open a terminal in the folder containing this README.
With Python 3.13, run

```sh
python -m pip install -r requirements.txt
python tools/fomc_ai.py
python tools/test_fomc_ai.py
python tools/test_fomc_tone.py
python tools/test_fed_speeches.py
```

After installation these checks run offline. The first script refits the
regressions and verifies every published AI score and its components for
minutes, statements, Chair press conferences and speeches. The six original ratings
per meeting are fixed inputs. The tests also check the dictionary histories.

For historical coefficients, run e.g. `python tools/fomc_ai.py --weights 2026`.
The included weights-future.csv uses the complete training panel for future
releases. See [methods and limitations](tools/fomc_tone.md) for details.
"""


def package(site):
    # Read the same histories the browser will load. Never walk the checkout
    # or copy a whole tools directory from a protected build.
    files = {"tools/" + name: (ROOT / "tools" / name).read_bytes() for name in TOOLS}
    for key in HISTORIES:
        path = f"assets/fomc-{key}.json"
        files[path] = (site / path).read_bytes()
    files["README.md"] = README.encode()
    files["requirements.txt"] = b"numpy==2.4.6\nlxml==6.1.1\npypdf==6.14.2\ntzdata>=2025.1\n"
    with tempfile.TemporaryDirectory() as folder:
        # Generate coefficients using only the files in the download.
        for name, data in files.items():
            target = Path(folder) / name
            target.parent.mkdir(exist_ok=True)
            target.write_bytes(data)
        files["weights-future.csv"] = subprocess.check_output(
            [sys.executable, "-B", "tools/fomc_ai.py", "--weights", "full"], cwd=folder)
    output = site / "assets/fomc-replication.zip"
    with ZipFile(output, "w") as archive:
        for name, data in sorted(files.items()):
            info = ZipInfo("FOMC-Hawk-Dove/" + name)
            archive.writestr(info, data, compress_type=ZIP_DEFLATED)
    return output


if __name__ == "__main__":
    print(package(Path(sys.argv[1])))
