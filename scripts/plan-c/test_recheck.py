"""A rework must close the original failure and all downstream checks on a fresh run."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from evidence import recheck, digest, encode, read


class ReworkTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        steps = {key:dict(owner=owner, kind='single', context='local', cases=['A02'],
                          event=key, role='learner', expected={'platform':{'eligible':False}})
                 for key,owner in [('eligibility','P6a'),('attempt','P6'),('records','P8')]}
        self.ledger = dict(issue='synthetic', responsible=5, origin=7, required=steps, attempts=[])
        context = dict(mode='preview', target='isolated', build='test', config='test')
        for i,broken in enumerate([['eligibility','attempt'],['records'],[]]):
            folder = self.root/str(i)
            folder.mkdir()
            run = 'run-'+str(i)
            identity = dict(commit=str(i)*40,clean=True)
            spec = dict(candidate=identity,run=run,contexts=dict(local=context),steps=steps)
            pin = digest(encode(spec))
            self.ledger['target'] = identity
            self.ledger['attempts'].append(dict(folder=str(i),manifest=pin,reason='test',reviewer='fixture'))
            observations = []
            self.save(folder,'manifest.json',spec)
            for key in steps:
                fields = dict(run=run,candidate=identity,step=key,role='learner',scope='platform',
                              context=context,event=key,operation=run+'-'+key,source='test')
                raw = self.save(folder,key+'.json',dict(fields,actual={'eligible':key in broken}))
                row = dict(fields,raw=raw,observedAt='2026-01-01T00:00:00Z',reviewer='fixture')
                observations.append(self.save(folder,key+'.obs',row))
            self.seal(folder,dict(observations=observations,run=run,manifest=pin,before=identity,
                                               after=identity,finished=True,exit=0))

    def seal(self,folder,index):
        self.ledger['attempts'][int(folder.name)]['indexSha256'] = self.save(folder,'index.json',index)['sha256']

    def test_preserve_finished_failed_and_interrupted_indexes(self):
        for n in range(3):
            folder = self.root/str(n)
            index = read(folder/'index.json')
            # The runner has already recorded its output. Changes require a
            # fresh attempt, even for a non-final round.
            with self.subTest(n=n), self.assertRaisesRegex(ValueError,'index'):
                self.save(folder,'index.json',dict(index,exit=1))
                self.check()
            self.save(folder,'index.json',index)
        self.assertTrue(self.check()['scopedPass'])
        del self.ledger['attempts'][1]['indexSha256']
        with self.assertRaisesRegex(ValueError,'index'):
            self.check()

    def test_interruption_cannot_replace_a_completed_run(self):
        folder = self.root/'1'
        original = read(folder/'index.json')
        self.save(folder,'index.json',dict(original,finished=False))
        with self.assertRaisesRegex(ValueError,'index'):
            self.check()
        self.seal(folder,dict(original,finished=False))
        self.assertEqual(self.check()['rounds'][1]['counts'],{'interrupted':3})
        self.save(folder,'index.json',original)
        with self.assertRaisesRegex(ValueError,'index'):
            self.check()

    @staticmethod
    def save(folder,name,value):
        (folder/name).write_bytes(encode(value))
        return dict(path=name,sha256=digest(encode(value)))

    def check(self):
        return recheck(self.root,self.ledger,digest(encode(self.ledger)))

    def test_two_returns_then_all_pass(self):
        result = self.check()
        self.assertEqual([row['scopedPass'] for row in result['rounds']], [False,False,True])
        self.assertTrue(result['scopedPass'])

    def test_no_old_results_or_stale_candidate(self):
        self.ledger['attempts'].append(self.ledger['attempts'][0])
        with self.assertRaisesRegex(ValueError,'already used'):
            self.check()
        self.ledger['attempts'] = self.ledger['attempts'][:2]
        with self.assertRaisesRegex(ValueError,'stale'):
            self.check()

    def test_missing_downstream_rerun(self):
        folder = self.root/'2'
        index = read(folder/'index.json')
        index['observations'].pop()
        self.seal(folder,index)
        self.assertFalse(self.check()['scopedPass'])

    def test_reduced_manifest(self):
        folder = self.root/'2'
        spec = read(folder/'manifest.json')
        del spec['steps']['records']
        self.ledger['attempts'][-1]['manifest'] = self.save(folder,'manifest.json',spec)['sha256']
        with self.assertRaisesRegex(ValueError,'requirements changed'):
            self.check()

    def test_interrupt_never_passes_but_does_not_erase_a_later_run(self):
        def interrupt(n):
            folder=self.root/str(n)
            index=read(folder/'index.json')
            index['finished']=False
            self.seal(folder,index)
        interrupt(1)
        result=self.check()
        self.assertEqual(result['rounds'][1]['counts'],{'interrupted':3})
        self.assertTrue(result['scopedPass'])
        interrupt(2)
        self.assertFalse(self.check()['scopedPass'])

    def test_context_cannot_quietly_change_to_default(self):
        folder = self.root/'2'
        spec = read(folder/'manifest.json')
        spec['contexts']['local']['mode']='default'
        self.ledger['attempts'][-1]['manifest'] = self.save(folder,'manifest.json',spec)['sha256']
        index = read(folder/'index.json')
        index.update(manifest=self.ledger['attempts'][-1]['manifest'],observations=[])
        self.seal(folder,index)
        with self.assertRaisesRegex(ValueError,'context changed'):
            self.check()

    def test_add_discovered_dependency_without_rewriting_old_evidence(self):
        folder=self.root/'0'
        spec=read(folder/'manifest.json')
        del spec['steps']['records']
        pin=self.save(folder,'manifest.json',spec)['sha256']
        index=read(folder/'index.json')
        index.update(manifest=pin,observations=index['observations'][:2])
        self.seal(folder,index)
        self.ledger['attempts'][0]['manifest']=pin
        self.ledger['attempts'][1]['additionReason']='Found an extra consumer'
        result=self.check()
        self.assertEqual(result['rounds'][1]['added'],['records'])
        self.assertTrue(result['scopedPass'])
        del self.ledger['attempts'][1]['additionReason']
        with self.assertRaisesRegex(ValueError,'addition'):
            self.check()

    def test_no_retroactive_omission_even_when_latest_is_complete(self):
        folder=self.root/'1'
        spec=read(folder/'manifest.json')
        del spec['steps']['attempt']
        self.ledger['attempts'][1]['manifest']=self.save(folder,'manifest.json',spec)['sha256']
        with self.assertRaisesRegex(ValueError,'requirements changed'):
            self.check()
