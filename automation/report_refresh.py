"""Show the failed refresh and its diagnostic on the GitHub Actions run page."""
import os
from html import escape
from pathlib import Path
import subprocess
import sys


def main():
    title, *command = sys.argv[1:]
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, errors="replace") as process:
        last_line = ""
        for line in process.stdout:
            print(line, end="", flush=True)
            if line.strip():
                last_line = line.strip()
        status = process.wait()
    if status:
        reason = last_line or f"Command exited with status {status} without a diagnostic."
        # Titles are fixed workflow labels. Escape workflow-command data separately.
        message = reason.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
        print(f"::error title={title}::{message}", flush=True)
        with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf-8") as summary:
            summary.write(f"### {title}\n\n<pre>{escape(reason)}</pre>\n\n")
    return status if status >= 0 else 128 - status


if __name__ == "__main__":
    sys.exit(main())
