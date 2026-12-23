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
            self.save(folder,'index.json',dict(observations=observations,run=run,manifest=pin,before=identity,
                                               after=identity,finished=True,exit=0))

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
        self.save(folder,'index.json',index)
        self.assertFalse(self.check()['scopedPass'])

    def test_reduced_manifest(self):
        folder = self.root/'2'
        spec = read(folder/'manifest.json')
        del spec['steps']['records']
        self.ledger['attempts'][-1]['manifest'] = self.save(folder,'manifest.json',spec)['sha256']
        with self.assertRaisesRegex(ValueError,'requirements changed'):
            self.check()
