from pathlib import Path
from contextlib import redirect_stdout
from io import StringIO
import json,subprocess,sys,tempfile,unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from push_updates import push_updates
from validate_barometers import GROUPS


class UpdatePushTests(unittest.TestCase):
    def git(self,root,*args):
        return subprocess.check_output(['git',*args],cwd=root,text=True,stderr=subprocess.STDOUT).strip()

    def fixture(self,base):
        remote=base/'remote.git';worker=base/'worker';editor=base/'editor'
        self.git(base,'init','--bare',str(remote))
        self.git(base,'clone',str(remote),str(worker))
        self.git(worker,'checkout','-b','main')
        self.git(worker,'config','user.name','Test');self.git(worker,'config','user.email','test@example.invalid')
        for manifest,models in GROUPS.values():
            for name in (manifest,*models):(worker/name).write_text(json.dumps(dict(version='current')))
        for name in ('code.txt','observations.txt'):(worker/name).write_text('original\n')
        self.git(worker,'add','.');self.git(worker,'commit','-m','Initial validated snapshot')
        self.git(worker,'push','-u','origin','main')
        self.git(base,'clone','--branch','main',str(remote),str(editor))
        self.git(editor,'config','user.name','Test');self.git(editor,'config','user.email','test@example.invalid')
        return remote,worker,editor

    def test_unrelated_concurrent_code_commit_is_preserved(self):
        with tempfile.TemporaryDirectory() as temp:
            remote,worker,editor=self.fixture(Path(temp))
            (worker/'observations.txt').write_text('generated update\n')
            self.git(worker,'commit','-am','Automatic observations')
            (editor/'code.txt').write_text('new code\n');self.git(editor,'commit','-am','User code change');self.git(editor,'push')
            with redirect_stdout(StringIO()):push_updates(worker)
            self.assertEqual(self.git(remote,'show','main:code.txt'),'new code')
            self.assertEqual(self.git(remote,'show','main:observations.txt'),'generated update')

    def test_conflicting_data_changes_are_never_forced_or_discarded(self):
        with tempfile.TemporaryDirectory() as temp:
            remote,worker,editor=self.fixture(Path(temp))
            (worker/'observations.txt').write_text('generated update\n');self.git(worker,'commit','-am','Automatic observations')
            (editor/'observations.txt').write_text('authoritative correction\n');self.git(editor,'commit','-am','User data correction');self.git(editor,'push')
            with redirect_stdout(StringIO()),self.assertRaisesRegex(RuntimeError,'no remote files overwritten'):push_updates(worker)
            self.assertEqual(self.git(remote,'show','main:observations.txt'),'authoritative correction')
            self.assertEqual((worker/'observations.txt').read_text(),'generated update\n')


if __name__=='__main__':unittest.main()
