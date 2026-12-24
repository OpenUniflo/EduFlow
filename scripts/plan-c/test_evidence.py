"""Negative controls for the scoped evidence reader. No credentials or real users."""
from copy import deepcopy
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from evidence import candidate, DEVICES, PLAN, SCOPES, digest, encode, inventory, read, replay

HERE = Path(__file__).parent


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.expected = dict(denominator=1, completed=0, recognizedAt=None, action='continue')
        self.identity = dict(commit='a'*40, tree='b'*40, plan='c'*64, lock='d'*64,
                             migrations='e'*40, clean=True)
        self.context = dict(target='isolated', config='atlas', build='test', mode='preview')
        self.spec = dict(candidate=self.identity, run='control', contexts={'local':self.context},
                         steps={'started':dict(kind='parity', role='learner', owner='P5', cases=['A34'],
                                               context='local', event='start',
                                               expected={s:self.expected for s in SCOPES})})
        self.pin = digest(encode(self.spec))
        self.index = dict(run='control', manifest=self.pin, before=deepcopy(self.identity),
                          after=deepcopy(self.identity), exit=0, finished=True, observations=[])
        for scope in SCOPES:
            self.capture(scope, self.expected)

    def save(self, name, obj):
        content = encode(obj)
        (self.root/name).write_bytes(content)
        return dict(path=name, sha256=digest(content))

    def capture(self, scope, actual):
        fields = dict(scope=scope, step='started', role='learner', event='start', operation='op-'+scope,
                      source='test', candidate=self.identity, run='control', context=self.context)
        raw = self.save(scope+'.json', dict(fields, actual=actual))
        row = dict(fields, raw=raw, observedAt='2026-01-01T00:01:02Z', reviewer='fixture')
        ref = self.save(scope+'-observation.json', row)
        refs = self.index['observations']
        refs[:] = [r for r in refs if r['path'] != ref['path']] + [ref]

    def check(self):
        return replay(self.spec, self.index, self.root, self.pin)

    def test_inventory(self):
        entries = inventory(PLAN.read_text())
        self.assertEqual(len(entries), 186)
        self.assertEqual(len(DEVICES), 4)
        with self.assertRaises(ValueError):
            inventory(PLAN.read_text().replace('| A01 ', '| A02 '))

    def test_rework_until_every_surface_passes(self):
        for scope in ('class-a','platform'):
            self.capture(scope, dict(self.expected, completed=1))
        self.assertEqual(self.check()['counts']['fail'], 2)
        self.capture('platform', self.expected)
        self.assertFalse(self.check()['scopedPass'])
        self.capture('class-a', self.expected)
        self.assertTrue(self.check()['scopedPass'])

    def test_missing_and_duplicate(self):
        lost = self.index['observations'].pop()
        result = self.check()
        self.assertFalse(result['scopedPass'])
        self.assertEqual(result['counts']['missing'], 1)
        self.index['observations'].extend([lost, lost])
        with self.assertRaises(ValueError):
            self.check()

    def test_missing_clock_is_not_observed_null(self):
        self.capture('platform', {k:v for k,v in self.expected.items() if k!='recognizedAt'})
        with self.assertRaises(ValueError):
            self.check()

    def test_edited_result_and_copied_raw_capture(self):
        path = self.root/'class-a.json'
        path.write_bytes((self.root/'platform.json').read_bytes())
        with self.assertRaisesRegex(ValueError, 'hash'):
            self.check()
        ref = self.index['observations'][1]
        row = read(self.root/ref['path'])
        row['raw']['sha256'] = digest(path.read_bytes())
        self.index['observations'][1] = self.save(ref['path'], row)
        with self.assertRaises(ValueError):
            self.check()

    def test_wrong_target_commit_or_truncated_run(self):
        self.index['exit'] = 1
        self.assertFalse(self.check()['scopedPass'])
        self.index['exit'] = 0
        for changes in (dict(finished=False),dict(after=dict(self.identity,commit='other')),
                        dict(before=dict(self.identity,clean=False)),dict(run='yesterday')):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                replay(self.spec, dict(self.index, **changes), self.root, self.pin)
        self.context = dict(self.context, target='other')
        self.capture('class-b', self.expected)
        with self.assertRaisesRegex(ValueError,'identity'):
            self.check()

    def test_no_forced_success_or_reduced_denominator(self):
        self.index['pass'] = True
        self.index['observations'].pop()
        self.assertFalse(self.check()['scopedPass'])
        self.spec['steps']['started']['expected'].pop('class-b')
        with self.assertRaises(ValueError):
            replay(self.spec, self.index, self.root, digest(encode(self.spec)))
        result = subprocess.run([sys.executable, str(HERE/'evidence.py'),'freeze','--final'],
                                capture_output=True, check=False)
        self.assertEqual(result.returncode, 2)
        self.assertIn(b'unrecognized arguments', result.stderr)

    def test_replay_clean_process(self):
        # The command-line boundary also compares against the actual checkout.
        self.save('manifest.json', self.spec)
        index_pin = self.save('index.json', self.index)['sha256']
        args = [sys.executable,str(HERE.resolve()/'evidence.py'),'replay',str(self.root),
                '--index-sha256',index_pin,'--manifest-sha256',self.pin]
        stale = subprocess.run(args, cwd=self.root, capture_output=True)
        self.assertEqual(stale.returncode,2)
        self.assertIn(b'wrong candidate',stale.stderr)
        self.identity = candidate()
        if not self.identity['clean']:
            # Development trees must reject even correctly pinned, matching evidence.
            self.spec['candidate']=self.identity
            with self.assertRaisesRegex(ValueError,'dirty'):
                self.check()
            return
        self.spec['candidate']=self.identity
        self.pin=args[-1]=self.save('manifest.json',self.spec)['sha256']
        self.index.update(before=self.identity,after=self.identity,manifest=self.pin)
        for scope in SCOPES:
            self.capture(scope,self.expected)
        args[-3]=self.save('index.json',self.index)['sha256']
        one = subprocess.check_output(args, cwd=self.root)
        two = subprocess.check_output(args, cwd=self.root)
        self.assertEqual(one,two)
        self.assertEqual(one.strip(),encode(self.check()))
        self.save('index.json',dict(self.index,exit=1))
        changed = subprocess.run(args,cwd=self.root,capture_output=True)
        self.assertEqual(changed.returncode,2)
        self.assertIn(b'untrusted run index',changed.stderr)
        missing = subprocess.run(args[:4]+args[-2:],cwd=self.root,capture_output=True)
        self.assertEqual(missing.returncode,2)
        self.assertIn(b'--index-sha256',missing.stderr)


if __name__ == '__main__':
    unittest.main()
