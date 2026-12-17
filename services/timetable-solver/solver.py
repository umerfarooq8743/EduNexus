"""EduNexus timetable solver (Google OR-Tools CP-SAT).

Reads one JSON problem on stdin and writes one JSON answer on stdout. The API prepares the problem from
the curriculum, teaching assignments, shifts, periods and rooms; this script only solves it. No LLM is
involved: every hard rule below is a constraint that CP-SAT must satisfy exactly.

Problem:
{
  "timeLimitSeconds": 20,
  "slots":   [{"id": "s1", "day": 0, "index": 0}],            # index = lesson position in the day
  "cliques": [["s1", "s9"]],                                   # slots that overlap in time (same day)
  "labRooms": 2,                                               # lab rooms on the campus
  "courses": [{"id": "c1", "section": "A", "teacher": "t1" | null, "demand": 5,
               "lab": false, "slots": ["s1", ...], "maxPerDay": 1}]
}

Hard rules:
  - every course gets exactly `demand` lessons, only in its section's slots;
  - a section has at most one lesson per slot;
  - a teacher teaches at most one lesson at any moment (all overlapping slots, across shifts);
  - a course has at most `maxPerDay` lessons per day;
  - lessons needing a lab never exceed the number of lab rooms at any moment.
Soft goals (minimised):
  - a course twice on one day when it could be spread out (weight 10);
  - lessons late in the day, so a section's free periods fall at the end (weight 1 per position).

Answer: {"status": "OPTIMAL" | "FEASIBLE" | "INFEASIBLE" | "MODEL_INVALID" | "UNKNOWN",
         "objective": number | null, "wallTimeMs": int, "lessons": [{"course": "c1", "slot": "s1"}]}
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict

from ortools.sat.python import cp_model


def solve(problem: dict) -> dict:
    slots = {s["id"]: s for s in problem["slots"]}
    courses = problem["courses"]
    model = cp_model.CpModel()

    x: dict[tuple[str, str], cp_model.IntVar] = {}
    for c in courses:
        for s in c["slots"]:
            if s in slots:
                x[(c["id"], s)] = model.NewBoolVar(f"x_{c['id']}_{s}")

    by_course: dict[str, list[str]] = defaultdict(list)
    by_section_slot: dict[tuple[str, str], list] = defaultdict(list)
    by_teacher_slot: dict[tuple[str, str], list] = defaultdict(list)
    lab_by_slot: dict[str, list] = defaultdict(list)
    for (cid, s), var in x.items():
        by_course[cid].append(s)
    course_by_id = {c["id"]: c for c in courses}
    for (cid, s), var in x.items():
        c = course_by_id[cid]
        by_section_slot[(c["section"], s)].append(var)
        if c.get("teacher"):
            by_teacher_slot[(c["teacher"], s)].append(var)
        if c.get("lab"):
            lab_by_slot[s].append(var)

    penalties = []
    for c in courses:
        cid = c["id"]
        avail = by_course.get(cid, [])
        model.Add(sum(x[(cid, s)] for s in avail) == int(c["demand"]))
        per_day: dict[int, list] = defaultdict(list)
        for s in avail:
            per_day[slots[s]["day"]].append(x[(cid, s)])
        days = max(1, len(per_day))
        ideal = -(-int(c["demand"]) // days)  # ceil: the fewest lessons per day that can fit
        for day_vars in per_day.values():
            model.Add(sum(day_vars) <= int(c.get("maxPerDay", ideal)))
            if ideal <= 1:
                continue  # at most one a day is already a hard rule
            # Spread: anything above `floor(demand / days)` on one day costs a penalty.
            floor = int(c["demand"]) // days
            extra = model.NewIntVar(0, len(day_vars), f"extra_{cid}_{len(penalties)}")
            model.Add(extra >= sum(day_vars) - max(floor, 1))
            penalties.append(10 * extra)

    for vars_ in by_section_slot.values():
        if len(vars_) > 1:
            model.Add(sum(vars_) <= 1)

    teachers = {c["teacher"] for c in courses if c.get("teacher")}
    lab_rooms = int(problem.get("labRooms", 0))
    for clique in problem.get("cliques", []):
        members = [s for s in clique if s in slots]
        for t in teachers:
            vars_ = [v for s in members for v in by_teacher_slot.get((t, s), [])]
            if len(vars_) > 1:
                model.Add(sum(vars_) <= 1)
        lab_vars = [v for s in members for v in lab_by_slot.get(s, [])]
        if lab_vars:
            model.Add(sum(lab_vars) <= lab_rooms)

    for (cid, s), var in x.items():
        if slots[s]["index"] > 0:
            penalties.append(slots[s]["index"] * var)

    model.Minimize(sum(penalties) if penalties else 0)

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(problem.get("timeLimitSeconds", 20))
    solver.parameters.num_workers = 8
    solver.parameters.random_seed = 7
    status = solver.Solve(model)
    name = solver.StatusName(status)
    lessons = []
    if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        lessons = [{"course": cid, "slot": s} for (cid, s), var in x.items() if solver.Value(var)]
    return {
        "status": name,
        "objective": solver.ObjectiveValue() if status in (cp_model.OPTIMAL, cp_model.FEASIBLE) else None,
        "wallTimeMs": int(solver.WallTime() * 1000),
        "lessons": lessons,
    }


def main() -> None:
    try:
        problem = json.load(sys.stdin)
        answer = solve(problem)
    except Exception as exc:  # noqa: BLE001 - the API needs a JSON answer, never a traceback on stdout
        answer = {"status": "ERROR", "error": f"{type(exc).__name__}: {exc}", "lessons": []}
    json.dump(answer, sys.stdout)


if __name__ == "__main__":
    main()
