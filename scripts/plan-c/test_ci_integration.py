"""Exercise the integration gate without a database, network or browser installation."""
from copy import deepcopy
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from ci_integration import BROWSER, check
from evidence import digest, encode


class IntegrationGate(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name)
        self.context = dict(candidate=dict(clean=True, commit='a'*40), run='31', attempt='2')
        expected = runpy.run_path(str(BROWSER))
        self.rows = [dict(engine=name, version='1', before=deepcopy(self.context['candidate']),
                          observations=dict(membership=deepcopy(expected['EXPECTED']),
                                            micro=deepcopy(expected['MICRO_EXPECTED'])),
                          bundles=dict(Progress='1'*64, Micro='2'*64)) for name in ['chromium','firefox']]
        self.pin = self.save(self.rows)

    def save(self, rows):
        log = b'\n'.join(map(encode,rows))
        (self.folder/'browser.jsonl').write_bytes(log)
        manifest = encode(dict(context=self.context, scopes='b'*64, browser=digest(log)))
        (self.folder/'index.json').write_bytes(manifest)
        return digest(manifest)

    def test_stale_or_altered_capture(self):
        for change in [dict(run='30'),dict(attempt='1'),dict(candidate={'commit':'x'})]:
            with self.assertRaisesRegex(ValueError,'stale'):
                check(self.folder,self.pin,dict(self.context,**change))
        with self.assertRaisesRegex(ValueError,'index mismatch'):
            check(self.folder,'c'*64,self.context)
        (self.folder/'browser.jsonl').write_text('')
        with self.assertRaisesRegex(ValueError,'browser report'):
            check(self.folder,self.pin,self.context)

    def test_both_browsers_must_observe_independent_accounts_even_with_a_new_index(self):
        for edit in [lambda r:r.pop(),
                     lambda r:r[0].update(comment='extra'),
                     lambda r:r[0].update(engine='firefox'),
                     lambda r:r[0]['before'].update(commit='b'*40),
                     lambda r:r[1]['bundles'].update(Micro='a'*64),
                     lambda r:r[0]['observations']['membership'][-1].__setitem__(0,20),
                     lambda r:r[1]['observations']['micro'][2].update(completed=True)]:
            rows=deepcopy(self.rows)
            edit(rows)
            with self.assertRaises(ValueError):
                check(self.folder,self.save(rows),self.context)

    def test_recompute_database_measurements(self):
        with patch('ci_integration.replay', return_value=dict(measurement=27)) as replay:
            self.assertEqual(check(self.folder,self.pin,self.context),27)
            replay.assert_called_once_with(self.folder/'scopes','b'*64)
            replay.side_effect = ValueError('missing one class')
            with self.assertRaisesRegex(ValueError,'missing one class'):
                check(self.folder,self.pin,self.context)
