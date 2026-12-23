"""A successful fixture or newly deleted route must not shrink the work list."""
import unittest
from unittest.mock import patch

from evidence import DEVICES, PLAN, inventory
from obligations import register, ROUTES


class Obligations(unittest.TestCase):
    def setUp(self):
        self.items=inventory(PLAN.read_text())

    def test_bidirectional(self):
        plan=register(self.items)
        stages=plan['stages']
        self.assertEqual(set(stages),set(range(1,12)))
        ids=set()
        for key,route in plan['routes'].items():
            owners={part['owner'] for part in route['checks']}
            if key.startswith('A'):
                self.assertIn(self.items[key]['owner'],owners)
                self.assertEqual(route['checks'][-1]['stage'],11)
            for check in route['checks']:
                self.assertNotIn(check['id'],ids)
                ids.add(check['id'])
                self.assertIn(check['id'],stages[check['stage']])
        self.assertEqual(len(ids),sum(map(len,stages.values())))
        self.assertEqual(set(plan['crossChecks']),{5,6,7})
        self.assertEqual(tuple(plan['deferredPhysicalOnly']),DEVICES)
        for key in DEVICES:
            self.assertIn(key+'/11/P10',stages[11])

    def test_missing_duplicate_and_order(self):
        for broken in (ROUTES.replace('A02 ','A01 '),ROUTES.split('\n',2)[2],
                       ROUTES.replace('P2,P5,P4 ','P5,P2,P4 ')):
            with patch('obligations.ROUTES',broken),self.assertRaises(ValueError):
                register(self.items)

    def test_downstream_receipts_and_qualification(self):
        routes=register(self.items)['routes']
        self.assertEqual([check['owner'] for check in routes['A02']['checks']],
                         ['P2','P5','P6a','P6','P7','P4','P8','联验','P10'])
        for key in ('F42','F43','F44','F45'):
            self.assertEqual([check['owner'] for check in routes[key]['checks']],['P0b','P1','P2','P10'])
            self.assertIn('获权接管者',routes[key]['roles'])
        for key in ('Dec1','Dec2','Dec3'):
            self.assertSetEqual(set(routes[key]['scopes']),{'platform','class-a','class-b'})

    def test_cross_stage_step_cannot_be_removed_even_if_first_owner_is_retained(self):
        for line, owner in [('A02 ', 'P4'),('A31 ', 'P9'),('R02 ', 'P4a')]:
            before=next(row for row in ROUTES.splitlines() if row.startswith(line))
            removed=before.replace(','+owner+',',',').replace(','+owner+' ',' ')
            self.assertNotEqual(before,removed)
            with patch('obligations.ROUTES',ROUTES.replace(before,removed)),self.assertRaisesRegex(
                    ValueError,'missing domain checks'):
                register(self.items)
