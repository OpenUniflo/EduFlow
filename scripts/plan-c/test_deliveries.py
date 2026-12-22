"""Guard the anonymized delivery input before any local database is opened."""
import json
from pathlib import Path
import subprocess
import sys
import unittest


def prepare(rows):
    return subprocess.run(
        [sys.executable, str(Path(__file__).with_name("prepare-deliveries.py"))],
        input=json.dumps(rows), capture_output=True, text=True, check=False,
    )


class DeliveryInput(unittest.TestCase):
    def setUp(self):
        self.row = dict(cohort=1, course=1, edition=1, task=1, round_no=1, publication=1,
                        learner=1, started=True, member=True, visible=True, archived=False,
                        consistent=True, submitted=False)

    def test_membership_and_multiple_learners(self):
        result = prepare([self.row, dict(self.row, learner=2, member=False, visible=False)])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("__DELIVERY_DATA__", result.stdout)

    def test_unknown_private_or_conflicting_data(self):
        for rows in (
            [], [self.row, self.row], [dict(self.row, submitted=True)],
            [dict(self.row, consistent=False)], [dict(self.row, learner=True)],
            [dict(self.row, learner=0)], [dict(self.row, task="unexpected")],
            [dict(self.row, text="sample")], [dict(self.row, archived=True)],
            [self.row, dict(self.row, publication=2, member=False, visible=False)],
            [self.row, dict(self.row, learner=2, task=2)],
        ):
            with self.subTest(rows=rows):
                result = prepare(rows)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, "")


if __name__ == "__main__":
    unittest.main()
