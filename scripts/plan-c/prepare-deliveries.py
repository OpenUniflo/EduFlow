"""Pipe the JSON array from legacy-deliveries.sql here. Local Docker only."""
import json
from pathlib import Path
import sys

rows = json.load(sys.stdin)
indices = {"cohort", "course", "edition", "task", "round_no", "publication", "learner"}
flags = {"started", "visible", "member", "archived", "consistent", "submitted"}
if not isinstance(rows, list) or not 0 < len(rows) <= 10000 or any(
    type(row) is not dict
    or row.keys() != indices | flags
    or any(type(row[k]) is not int or not int(k != "learner") <= row[k] <= 10000
           for k in indices)
    or any(type(row[k]) is not bool for k in flags)
    or not row["consistent"] or row["submitted"]
    or (row["learner"] == 0 and (row["started"] or row["member"]))
    or row["visible"] != (row["member"] and not row["archived"])
    for row in rows
):
    sys.exit("Expected consistent anonymous legacy deliveries without submissions")

releases, rounds, memberships, courses = {}, {}, {}, {}
seen = set()
for row in rows:
    cohort, course, task, publication, learner = (
        row[k] for k in ("cohort", "course", "task", "publication", "learner")
    )
    identity = (cohort, course, task)
    release = (*identity, row["edition"], row["round_no"], bool(learner))
    if (
        releases.setdefault(publication, release) != release
        or rounds.setdefault(row["round_no"], identity) != identity
        or courses.setdefault(course, row["archived"]) != row["archived"]
        or memberships.setdefault((cohort, learner), row["member"]) != row["member"]
        or (publication, learner) in seen
    ):
        sys.exit("Duplicate or conflicting legacy delivery")
    seen.add((publication, learner))

here = Path(__file__).resolve().parent
print((here / "restore-deliveries.sql").read_text().replace(
    "__DELIVERY_DATA__", json.dumps(rows, separators=(",", ":"))
))
