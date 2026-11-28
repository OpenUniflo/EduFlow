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
        for record in records:
            if record.get("recordType") == "decision":
                decisions.add((file, record["decision"]))
            if record.get("recordType") != "step" or record.get("attempt") != 1:
                continue
            if record.get("assessmentContext") != "independent":
                continue
            if record["outcome"] not in ("correct", "incorrect") or not record["standards"]:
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
        for row in records:
            if row.get("recordType") != "decision":
                continue
            observations = row["observations"]
            for event in observations:
                if event.get("kind") != "opened" or not event.get("scoped"):
                    continue
                target = next((t for t in row["targets"] if t["assignment"] == event["goalAssignment"]), None)
                if not target:
                    continue
                method = next((a["method"] for a in target.get("activities") or [] if a["path"] == event["path"]), "unknown")
                previous_proof = any(s.get("proofKind") for s in target.get("standards") or [])
                group = groups[(previous_proof, method, event.get("selectionSource") or "unknown")]
                group["choices"] += 1
                group["subjects"].add(subject)
                matching = [s for s in records if s.get("recordType") == "step" and s.get("assessmentContext") == "independent"
                            and s.get("attempt") == 1 and s.get("decision") == row["decision"] and s["at"] >= event["time"]
                            and any(r["criterionId"] == target["current"] and r["version"] == target["currentVersion"] for r in s["standards"])]
                if matching:
                    group["linkedChecks"] += 1
                    group["lagSeconds"].append((datetime.fromisoformat(matching[0]["at"]) - datetime.fromisoformat(event["time"])).total_seconds())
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
