"""Evaluate a smoothed first-attempt baseline on future, held-out learners.

Pass one authorized JSONL export per pseudonymous learner, a UTC cutoff for
training, and separate training and evaluation file lists. No raw answer text
is used. Prints aggregate support, missing outcomes and held-out Brier score.
"""
import argparse
from collections import Counter, defaultdict
from datetime import datetime
import json
from pathlib import Path


def independent_first(step, lineage):
    if (step.get("recordType") != "step" or step.get("assessmentContext") != "independent"
            or step.get("attempt") != 1 or step.get("outcome") not in ("correct", "incorrect")):
        return False
    details = lineage.get(step["sequence"])
    # A historical independent check has unknown hint status. Keep it out of unassisted labels.
    return bool(details and details["unassistedFirstCheck"])


def read_samples(files):
    samples = []
    decisions = set()
    labeled = set()
    subjects = set()
    for file in files:
        records = [json.loads(line) for line in file.read_text().splitlines()]
        owners = [record["subject"] for record in records if record.get("recordType") == "subject"]
        if len(owners) != 1 or owners[0] in subjects:
            raise ValueError("Expected a single, distinct authorized learner per export")
        subjects.add(owners[0])
        lineage = {r["sequence"]: r for r in records if r.get("recordType") == "attemptLineage"}
        for record in records:
            if record.get("recordType") == "decision":
                decisions.add((file, record["decision"]))
            if not independent_first(record, lineage) or not record["standards"]:
                continue
            for ref in record["standards"]:
                samples.append((datetime.fromisoformat(record["at"]), (ref["criterionId"], ref["version"]),
                                record["outcome"] == "correct"))
            labeled.add((file, record.get("decision")))
    return samples, len(decisions - labeled), subjects


def exposure_coverage(files):
    """Count observable choices and matching independent first answers, with no implied causal assignment."""
    groups = defaultdict(lambda: {"subjects": set(), "choices": 0, "linkedChecks": 0, "lagSeconds": []})
    for file in files:
        records = [json.loads(line) for line in file.read_text().splitlines()]
        subject = next(row["subject"] for row in records if row.get("recordType") == "subject")
        decisions = {r["decision"]: r for r in records if r.get("recordType") == "decision"}
        lineage = {r["sequence"]: r for r in records if r.get("recordType") == "attemptLineage"}
        offers = {r["event"]: r for r in records if r.get("recordType") == "activityOffer"}
        labels = [r for r in records if independent_first(r, lineage)]
        for event_id, event in offers.items():
            if event["kind"] != "opened" or event.get("exposure") not in offers:
                continue
            row = decisions.get(event["decision"])
            if not row:
                continue
            target = next((t for t in row["targets"] if t["assignment"] == event["goalAssignment"]), None)
            if not target:
                continue
            method = next((a["method"] for a in target.get("activities") or [] if a["path"] == event["path"]), "unknown")
            previous_proof = any(s.get("proofKind") for s in target.get("standards") or [])
            group = groups[(previous_proof, method, event.get("choiceSource") or "unknown")]
            group["choices"] += 1
            group["subjects"].add(subject)
            following = {key for key, check in offers.items() if check.get("parentChoice") == event_id}
            matching = [step for step in labels if lineage[step["sequence"]]["choice"] in following | {event_id}
                        and step["decision"] == row["decision"] and step["at"] >= event["at"]
                        and any(ref["criterionId"] == target["current"] and ref["version"] == target["currentVersion"]
                                for ref in step["standards"])]
            if matching:
                group["linkedChecks"] += 1
                group["lagSeconds"].append((datetime.fromisoformat(matching[0]["at"]) - datetime.fromisoformat(event["at"])).total_seconds())
    return [{"priorProof": key[0], "method": key[1], "source": key[2], "learners":len(g["subjects"]),
             "choices":g["choices"], "linkedChecks":g["linkedChecks"], "missingFraction":1-g["linkedChecks"]/g["choices"],
             "meanLabelLagSeconds":sum(g["lagSeconds"])/len(g["lagSeconds"]) if g["lagSeconds"] else None}
            for key,g in sorted(groups.items())]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--train", type=Path, nargs="+", required=True)
    parser.add_argument("--evaluate", type=Path, nargs="+", required=True)
    parser.add_argument("--split-at", type=datetime.fromisoformat, required=True)
    args = parser.parse_args()
    train_files = {p.resolve() for p in args.train}
    eval_files = {p.resolve() for p in args.evaluate}
    if train_files & eval_files or not args.split_at.tzinfo:
        parser.error("Use disjoint learner exports and a timezone-aware cutoff")
    train, train_missing, train_subjects = read_samples(train_files)
    evaluation, eval_missing, eval_subjects = read_samples(eval_files)
    if train_subjects & eval_subjects:
        parser.error("Training and evaluation contain the same learner")
    totals = Counter()
    correct = Counter()
    for at, standard, passed in train:
        if at < args.split_at:
            totals[standard] += 1
            correct[standard] += int(passed)
    errors = []
    for at, standard, passed in evaluation:
        if at >= args.split_at:
            probability = (1 + correct[standard]) / (2 + totals[standard])
            errors.append((probability - passed) ** 2)
    print(json.dumps({"trainLearners":len(train_files),"evaluationLearners":len(eval_files),
                      "trainLabels":sum(totals.values()),"evaluationLabels":len(errors),
                      "decisionsWithoutLinkedFirstAnswer":train_missing + eval_missing,
                      "choiceCoverage":exposure_coverage(train_files | eval_files),
                      "brier":sum(errors) / len(errors) if errors and totals else None}))


if __name__ == "__main__":
    main()
