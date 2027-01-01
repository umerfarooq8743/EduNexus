"""EduNexus timetable solver (Google OR-Tools CP-SAT).

Reads one JSON problem on stdin and writes one JSON answer on stdout. The API prepares the problem from
the curriculum, teaching assignments, shifts, periods, rooms and teacher availability; this script only
solves it. No LLM is involved: every hard rule below is a constraint that CP-SAT must satisfy exactly.

Problem:
{
  "timeLimitSeconds": 20,
  "slots":   [{"id": "s1", "day": 0, "index": 0, "next": "s2" | null}],  # index = lesson position in the day;
                                                                         # next = the lesson right after it, with no break between
  "cliques": [["s1", "s9"]],                                   # slots that overlap in time (same day)
  "labRooms": 2,                                               # lab rooms on the campus
  "courses": [{"id": "c1", "section": "A", "teacher": "t1" | null, "demand": 5,
               "lab": false, "slots": ["s1", ...], "maxPerDay": 1, "doubles": 0}],
  "teachers": [{"id": "t1", "unavailable": ["s1"], "avoid": ["s2"], "preferred": ["s3"],
                "maxPerDay": 4 | null, "maxPerWeek": 18 | null}]   # only teachers with rules
}

Hard rules:
  - every course gets exactly `demand` lessons, only in its section's slots;
  - a section has at most one lesson per slot;
  - a teacher teaches at most one lesson at any moment (all overlapping slots, across shifts);
  - a course has at most `maxPerDay` sessions a day (a double period counts as one session);
  - lessons needing a lab never exceed the number of lab rooms at any moment;
  - a teacher never teaches in a slot marked unavailable, nor more than their daily or weekly limit;
  - a course with `doubles` gets exactly that many double periods: two lessons in a row on the same day,
    never across a break, at most one double a day.
Soft goals (minimised):
  - a course twice on one day when it could be spread out (weight 10);
  - a lesson in a period its teacher asked to avoid (weight 8);
  - a lesson outside the periods its teacher prefers, when the teacher marked any (weight 8);
  - lessons late in the day, so a section's free periods fall at the end (weight 1 per position).

When no timetable exists, the answer names the teachers whose availability rules and the courses whose double
periods are part of the reason ("conflicts"). Each teacher's rules and each course's doubles are switched on
by an assumption literal; CP-SAT reports a set of assumptions that is enough to prove infeasibility, which is
then reduced by trying the solve without each one.

Answer: {"status": "OPTIMAL" | "FEASIBLE" | "INFEASIBLE" | "MODEL_INVALID" | "UNKNOWN",
         "objective": number | null, "wallTimeMs": int, "lessons": [{"course": "c1", "slot": "s1"}],
         "conflicts": {"teachers": ["t1"], "doubles": ["c1"]}}   # conflicts only when INFEASIBLE
"""

from __future__ import annotations

import json
import sys
import time
from collections import defaultdict

from ortools.sat.python import cp_model

W_SPREAD = 10
W_AVOID = 8
W_NOT_PREFERRED = 8
#: At most this many extra solves are spent narrowing down why a timetable is impossible.
MAX_DIAGNOSIS_SOLVES = 12


def _new_solver(seconds: float) -> cp_model.CpSolver:
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = max(0.5, float(seconds))
    solver.parameters.num_workers = 8
    solver.parameters.random_seed = 7
    return solver


def solve(problem: dict) -> dict:
    started = time.monotonic()
    time_limit = float(problem.get("timeLimitSeconds", 20))
    slots = {s["id"]: s for s in problem["slots"]}
    courses = problem["courses"]
    rules = {t["id"]: t for t in problem.get("teachers", [])}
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

    # Assumption literals: one per teacher with rules, one per course with double periods.
    assumptions: list[cp_model.IntVar] = []
    meaning: dict[int, tuple[str, str]] = {}

    def assumption(kind: str, key: str) -> cp_model.IntVar:
        lit = model.NewBoolVar(f"{kind}_{key}")
        assumptions.append(lit)
        meaning[lit.Index()] = (kind, key)
        return lit

    penalties = []
    for c in courses:
        cid = c["id"]
        avail = by_course.get(cid, [])
        demand = int(c["demand"])
        model.Add(sum(x[(cid, s)] for s in avail) == demand)
        per_day: dict[int, list] = defaultdict(list)
        for s in avail:
            per_day[slots[s]["day"]].append(x[(cid, s)])

        # Double periods: y = 1 when both lessons of a back-to-back pair are this course's.
        doubles = int(c.get("doubles", 0) or 0)
        pairs_by_day: dict[int, list] = defaultdict(list)
        with_doubles = None
        if doubles > 0:
            with_doubles = assumption("doubles", cid)
            in_course = set(avail)
            pairs_by_slot: dict[str, list] = defaultdict(list)
            for s in avail:
                nxt = slots[s].get("next")
                if nxt and nxt in in_course:
                    y = model.NewBoolVar(f"y_{cid}_{s}")
                    model.AddImplication(y, x[(cid, s)])
                    model.AddImplication(y, x[(cid, nxt)])
                    pairs_by_day[slots[s]["day"]].append(y)
                    pairs_by_slot[s].append(y)
                    pairs_by_slot[nxt].append(y)
            for ys in pairs_by_slot.values():
                if len(ys) > 1:
                    model.Add(sum(ys) <= 1)  # a lesson belongs to one double at most
            for ys in pairs_by_day.values():
                model.Add(sum(ys) <= 1)  # at most one double a day
            all_pairs = [y for ys in pairs_by_day.values() for y in ys]
            model.Add(sum(all_pairs) == doubles).OnlyEnforceIf(with_doubles)

        sessions = max(demand - doubles, 0)
        days = max(1, len(per_day))
        ideal = -(-sessions // days)  # ceil: the fewest sessions per day that can fit
        cap = int(c.get("maxPerDay", ideal))
        for day, day_vars in per_day.items():
            day_pairs = pairs_by_day.get(day, [])
            if with_doubles is None:
                model.Add(sum(day_vars) <= cap)
            else:
                # A double counts as one session, so a day with a double may hold one more lesson. Without the
                # doubles (only while explaining an impossible timetable) the usual cap for the demand applies.
                model.Add(sum(day_vars) <= cap + sum(day_pairs)).OnlyEnforceIf(with_doubles)
                model.Add(sum(day_vars) <= max(cap, -(-demand // days))).OnlyEnforceIf(with_doubles.Not())
            if ideal <= 1:
                continue  # at most one session a day is already a hard rule
            # Spread: anything above `floor(sessions / days)` on one day costs a penalty.
            floor = sessions // days
            extra = model.NewIntVar(0, len(day_vars), f"extra_{cid}_{len(penalties)}")
            model.Add(extra >= sum(day_vars) - sum(day_pairs) - max(floor, 1))
            penalties.append(W_SPREAD * extra)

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

    # Teacher availability: hard rules under the teacher's assumption, soft preferences always.
    for tid, rule in rules.items():
        if tid not in teachers:
            continue
        lessons = [(s, v) for (t, s), vs in by_teacher_slot.items() if t == tid for v in vs]
        unavailable = set(rule.get("unavailable") or [])
        max_day = rule.get("maxPerDay")
        max_week = rule.get("maxPerWeek")
        if unavailable or max_day or max_week:
            lit = assumption("teacher", tid)
            for s, v in lessons:
                if s in unavailable:
                    model.AddImplication(lit, v.Not())
            if max_week:
                model.Add(sum(v for _, v in lessons) <= int(max_week)).OnlyEnforceIf(lit)
            if max_day:
                per_day: dict[int, list] = defaultdict(list)
                for s, v in lessons:
                    per_day[slots[s]["day"]].append(v)
                for day_vars in per_day.values():
                    if len(day_vars) > int(max_day):
                        model.Add(sum(day_vars) <= int(max_day)).OnlyEnforceIf(lit)
        avoid = set(rule.get("avoid") or [])
        preferred = set(rule.get("preferred") or [])
        for s, v in lessons:
            if s in avoid:
                penalties.append(W_AVOID * v)
            if preferred and s not in preferred:
                penalties.append(W_NOT_PREFERRED * v)

    for (cid, s), var in x.items():
        if slots[s]["index"] > 0:
            penalties.append(slots[s]["index"] * var)

    model.Minimize(sum(penalties) if penalties else 0)
    if assumptions:
        model.AddAssumptions(assumptions)

    solver = _new_solver(time_limit)
    status = solver.Solve(model)
    name = solver.StatusName(status)
    lessons = []
    if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        lessons = [{"course": cid, "slot": s} for (cid, s), var in x.items() if solver.Value(var)]
    answer = {
        "status": name,
        "objective": solver.ObjectiveValue() if status in (cp_model.OPTIMAL, cp_model.FEASIBLE) else None,
        "wallTimeMs": int(solver.WallTime() * 1000),
        "lessons": lessons,
    }
    if status == cp_model.INFEASIBLE and assumptions:
        core = _diagnose(model, solver, started, time_limit)
        answer["conflicts"] = {
            "teachers": sorted(meaning[i][1] for i in core if meaning[i][0] == "teacher"),
            "doubles": sorted(meaning[i][1] for i in core if meaning[i][0] == "doubles"),
        }
        answer["wallTimeMs"] = int((time.monotonic() - started) * 1000)
    return answer


def _diagnose(model: cp_model.CpModel, solver: cp_model.CpSolver, started: float, time_limit: float) -> list[int]:
    """Assumption indices that are enough, together with the fixed rules, to make the problem infeasible.

    Starts from CP-SAT's own core and drops every assumption the problem stays infeasible without
    (deletion filter), within a few extra solves. An empty list means the fixed rules alone are impossible.
    """
    core = list(solver.SufficientAssumptionsForInfeasibility())
    needed = list(core)
    for idx in core[:MAX_DIAGNOSIS_SOLVES]:
        remaining = time_limit - (time.monotonic() - started)
        if remaining <= 1:
            break
        trial = [i for i in needed if i != idx]
        model.ClearAssumptions()
        model.AddAssumptions([model.GetBoolVarFromProtoIndex(i) for i in trial])
        probe = _new_solver(min(remaining, 10.0))
        probe.parameters.stop_after_first_solution = True  # feasibility is all we need, not the best timetable
        status = probe.Solve(model)
        if status == cp_model.INFEASIBLE:
            needed = trial  # still impossible without it: not part of the reason
    return needed


def main() -> None:
    try:
        problem = json.load(sys.stdin)
        answer = solve(problem)
    except Exception as exc:  # noqa: BLE001 - the API needs a JSON answer, never a traceback on stdout
        answer = {"status": "ERROR", "error": f"{type(exc).__name__}: {exc}", "lessons": []}
    json.dump(answer, sys.stdout)


if __name__ == "__main__":
    main()
