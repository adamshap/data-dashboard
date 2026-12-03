"""Save generated updates safely when unrelated code commits arrive mid-run."""
from pathlib import Path
import subprocess
from validate_barometers import validate

def push_updates(root,attempts=3):
    root=Path(root)
    def git(*args):
        return subprocess.run(['git',*args],cwd=root,text=True,capture_output=True)
    branch=git('branch','--show-current').stdout.strip()
    if not branch:raise RuntimeError('Generated updates need an attached branch')
    validate(root)
    for attempt in range(attempts):
        result=git('push','origin','HEAD:refs/heads/'+branch)
        if result.returncode==0:
            print(result.stdout+result.stderr,flush=True);return
        print(result.stderr,flush=True)
        fetched=git('fetch','origin',branch)
        if fetched.returncode:raise RuntimeError('Could not refresh update branch: '+fetched.stderr)
        remote=git('rev-parse','FETCH_HEAD').stdout.strip()
        # An up-to-date ancestor means this was not a concurrent-commit rejection
        # (for example, a permissions/network failure). Do not mask that error.
        if git('merge-base','--is-ancestor',remote,'HEAD').returncode==0:
            raise RuntimeError('Update push failed: '+result.stderr)
        rebased=git('rebase',remote)
        if rebased.returncode:
            git('rebase','--abort')
            raise RuntimeError('Concurrent data conflict; no remote files overwritten. '+rebased.stderr)
        # Independently advanced datasets must still match all five barometers.
        validate(root)
        print('Preserved the concurrent commit; retrying validated update push.',flush=True)
    raise RuntimeError('Update branch kept changing; retry on the next scheduled run')

if __name__=='__main__':push_updates(Path(__file__).resolve().parents[1])
