"""Unit tests for the CP-SAT timetable model: python -m unittest -v (from this folder, inside the venv)."""

import unittest
from collections import Counter, defaultdict

from solver import solve


def grid(days=5, periods=6, prefix="s"):
    slots = [{"id": f"{prefix}{d}_{p}", "day": d, "index": p} for d in range(days) for p in range(periods)]
    cliques = [[s["id"]] for s in slots]
    return slots, cliques


class SolverTest(unittest.TestCase):
    def test_meets_demand_without_clashes(self):
        slots, cliques = grid()
        ids = [s["id"] for s in slots]
        courses = []
        for sec in ("A", "B"):
            courses += [
                {"id": f"{sec}-MTH", "section": sec, "teacher": "T1", "demand": 5, "slots": ids},
                {"id": f"{sec}-ENG", "section": sec, "teacher": "T2", "demand": 5, "slots": ids},
                {"id": f"{sec}-SCI", "section": sec, "teacher": None, "demand": 4, "slots": ids},
            ]
        out = solve({"slots": slots, "cliques": cliques, "courses": courses, "timeLimitSeconds": 10})
        self.assertIn(out["status"], ("OPTIMAL", "FEASIBLE"))
        per_course = Counter(l["course"] for l in out["lessons"])
        self.assertEqual(per_course["A-MTH"], 5)
        self.assertEqual(per_course["B-SCI"], 4)
        teacher = {c["id"]: c["teacher"] for c in courses}
        section = {c["id"]: c["section"] for c in courses}
        seen_teacher, seen_section = set(), set()
        for l in out["lessons"]:
            key = (section[l["course"]], l["slot"])
            self.assertNotIn(key, seen_section)
            seen_section.add(key)
            if teacher[l["course"]]:
                tkey = (teacher[l["course"]], l["slot"])
                self.assertNotIn(tkey, seen_teacher)
                seen_teacher.add(tkey)
        # Five lessons over five days: once a day.
        days = Counter(l["slot"].split("_")[0] for l in out["lessons"] if l["course"] == "A-MTH")
        self.assertEqual(set(days.values()), {1})

    def test_free_periods_fall_at_the_end_of_the_day(self):
        slots, cliques = grid(days=1, periods=4)
        ids = [s["id"] for s in slots]
        out = solve({"slots": slots, "cliques": cliques, "courses": [{"id": "c", "section": "A", "teacher": None, "demand": 1, "slots": ids}]})
        self.assertEqual(out["status"], "OPTIMAL")
        self.assertEqual(out["lessons"], [{"course": "c", "slot": "s0_0"}])

    def test_overlapping_shifts_share_the_teacher(self):
        # Morning slot m0 and afternoon slot a0 overlap in time: one teacher can't take both.
        slots = [{"id": "m0", "day": 0, "index": 0}, {"id": "a0", "day": 0, "index": 0}]
        cliques = [["m0", "a0"]]
        courses = [
            {"id": "x", "section": "A", "teacher": "T", "demand": 1, "slots": ["m0"]},
            {"id": "y", "section": "B", "teacher": "T", "demand": 1, "slots": ["a0"]},
        ]
        out = solve({"slots": slots, "cliques": cliques, "courses": courses})
        self.assertEqual(out["status"], "INFEASIBLE")

    def test_lab_rooms_limit_parallel_lab_lessons(self):
        slots, cliques = grid(days=1, periods=2)
        ids = [s["id"] for s in slots]
        courses = [{"id": f"{s}-LAB", "section": s, "teacher": None, "demand": 1, "lab": True, "slots": ids} for s in "ABC"]
        self.assertEqual(solve({"slots": slots, "cliques": cliques, "labRooms": 1, "courses": courses})["status"], "INFEASIBLE")
        out = solve({"slots": slots, "cliques": cliques, "labRooms": 2, "courses": courses})
        self.assertIn(out["status"], ("OPTIMAL", "FEASIBLE"))
        per_slot = defaultdict(int)
        for l in out["lessons"]:
            per_slot[l["slot"]] += 1
        self.assertLessEqual(max(per_slot.values()), 2)

    def test_over_demand_is_infeasible(self):
        slots, cliques = grid(days=1, periods=2)
        ids = [s["id"] for s in slots]
        out = solve({"slots": slots, "cliques": cliques, "courses": [{"id": "c", "section": "A", "teacher": None, "demand": 3, "maxPerDay": 3, "slots": ids}]})
        self.assertEqual(out["status"], "INFEASIBLE")
        self.assertEqual(out["lessons"], [])
        self.assertNotIn("conflicts", out)  # no availability rules or doubles to blame


def linked(days=5, periods=6, break_after=None):
    """A grid whose slots know the lesson right after them; `break_after` = index followed by a break."""
    slots, cliques = grid(days, periods)
    for s in slots:
        d, p = s["day"], s["index"]
        s["next"] = f"s{d}_{p + 1}" if p + 1 < periods and p != break_after else None
    return slots, cliques


class AvailabilityTest(unittest.TestCase):
    def test_unavailable_periods_are_never_used(self):
        slots, cliques = grid()
        ids = [s["id"] for s in slots]
        # T1 is away on day 0 and in the first two periods of every day.
        off = [s["id"] for s in slots if s["day"] == 0 or s["index"] < 2]
        courses = [
            {"id": "A-MTH", "section": "A", "teacher": "T1", "demand": 4, "slots": ids},
            {"id": "B-MTH", "section": "B", "teacher": "T1", "demand": 4, "slots": ids},
            {"id": "A-ENG", "section": "A", "teacher": "T2", "demand": 5, "slots": ids},
        ]
        out = solve({"slots": slots, "cliques": cliques, "courses": courses, "teachers": [{"id": "T1", "unavailable": off}], "timeLimitSeconds": 10})
        self.assertIn(out["status"], ("OPTIMAL", "FEASIBLE"))
        t1 = [l["slot"] for l in out["lessons"] if l["course"] in ("A-MTH", "B-MTH")]
        self.assertEqual(len(t1), 8)
        self.assertFalse(set(t1) & set(off))
        # T2 has no rules and still gets the morning periods that free up.
        self.assertEqual(Counter(l["course"] for l in out["lessons"])["A-ENG"], 5)

    def test_impossible_availability_names_the_teacher(self):
        slots, cliques = grid(days=2, periods=3)
        ids = [s["id"] for s in slots]
        off = [s["id"] for s in slots if s["day"] == 0]  # T1 only free on day 1: three periods
        courses = [
            {"id": "A-MTH", "section": "A", "teacher": "T1", "demand": 2, "maxPerDay": 2, "slots": ids},
            {"id": "B-MTH", "section": "B", "teacher": "T1", "demand": 2, "maxPerDay": 2, "slots": ids},
            {"id": "A-ENG", "section": "A", "teacher": "T2", "demand": 2, "slots": ids},
        ]
        rules = [{"id": "T1", "unavailable": off}, {"id": "T2", "unavailable": [ids[0]]}]
        out = solve({"slots": slots, "cliques": cliques, "courses": courses, "teachers": rules})
        self.assertEqual(out["status"], "INFEASIBLE")
        self.assertEqual(out["conflicts"], {"teachers": ["T1"], "doubles": []})

    def test_part_time_limits(self):
        slots, cliques = grid(days=5, periods=4)
        ids = [s["id"] for s in slots]
        courses = [{"id": f"{sec}-ART", "section": sec, "teacher": "T", "demand": 3, "slots": ids} for sec in "AB"]
        out = solve({"slots": slots, "cliques": cliques, "courses": courses, "teachers": [{"id": "T", "maxPerDay": 2, "maxPerWeek": 6}]})
        self.assertIn(out["status"], ("OPTIMAL", "FEASIBLE"))
        days = Counter(l["slot"].split("_")[0] for l in out["lessons"])
        self.assertEqual(sum(days.values()), 6)
        self.assertLessEqual(max(days.values()), 2)
        # Six lessons, one a day at most, over five days: impossible.
        out = solve({"slots": slots, "cliques": cliques, "courses": courses, "teachers": [{"id": "T", "maxPerDay": 1}]})
        self.assertEqual(out["status"], "INFEASIBLE")
        self.assertEqual(out["conflicts"]["teachers"], ["T"])
        out = solve({"slots": slots, "cliques": cliques, "courses": courses, "teachers": [{"id": "T", "maxPerWeek": 5}]})
        self.assertEqual(out["status"], "INFEASIBLE")

    def test_preferred_and_avoided_periods_move_lessons(self):
        slots, cliques = grid(days=1, periods=4)
        ids = [s["id"] for s in slots]
        course = [{"id": "c", "section": "A", "teacher": "T", "demand": 1, "slots": ids}]
        base = {"slots": slots, "cliques": cliques, "courses": course}
        # Without preferences the lesson goes first thing (free periods at the end of the day).
        self.assertEqual(solve(base)["lessons"], [{"course": "c", "slot": "s0_0"}])
        # A preferred last period outweighs keeping the free periods at the end.
        out = solve({**base, "teachers": [{"id": "T", "preferred": ["s0_3"]}]})
        self.assertEqual(out["lessons"], [{"course": "c", "slot": "s0_3"}])
        # Avoiding the first period moves it to the next one; avoiding is soft, so it never blocks.
        out = solve({**base, "teachers": [{"id": "T", "avoid": ["s0_0"]}]})
        self.assertEqual(out["lessons"], [{"course": "c", "slot": "s0_1"}])
        out = solve({**base, "teachers": [{"id": "T", "avoid": ids}]})
        self.assertEqual(out["status"], "OPTIMAL")
        self.assertEqual(len(out["lessons"]), 1)


class DoublePeriodTest(unittest.TestCase):
    def doubles(self, lessons, course):
        by_day = defaultdict(list)
        for l in lessons:
            if l["course"] == course:
                d, p = l["slot"][1:].split("_")
                by_day[int(d)].append(int(p))
        return {d: sorted(ps) for d, ps in by_day.items()}

    def test_double_periods_are_back_to_back_and_not_across_a_break(self):
        slots, cliques = linked(days=5, periods=6, break_after=2)  # break between periods 2 and 3
        ids = [s["id"] for s in slots]
        courses = [
            {"id": "SCI", "section": "A", "teacher": "T1", "demand": 5, "maxPerDay": 1, "doubles": 2, "slots": ids},
            {"id": "MTH", "section": "A", "teacher": "T2", "demand": 5, "slots": ids},
        ]
        out = solve({"slots": slots, "cliques": cliques, "courses": courses, "timeLimitSeconds": 10})
        self.assertIn(out["status"], ("OPTIMAL", "FEASIBLE"))
        days = self.doubles(out["lessons"], "SCI")
        self.assertEqual(sum(len(p) for p in days.values()), 5)
        pairs = [ps for ps in days.values() if len(ps) == 2]
        self.assertEqual(len(pairs), 2)  # two doubles, on different days
        for a, b in pairs:
            self.assertEqual(b, a + 1)
            self.assertNotEqual(a, 2)  # periods 2 and 3 have the break between them
        self.assertEqual(sorted(len(p) for p in days.values()), [1, 2, 2])

    def test_doubles_that_cannot_fit_are_named(self):
        # Only one period before the break and one after on the single day: no back-to-back pair.
        slots, cliques = linked(days=1, periods=2, break_after=0)
        ids = [s["id"] for s in slots]
        courses = [{"id": "SCI", "section": "A", "teacher": None, "demand": 2, "maxPerDay": 1, "doubles": 1, "slots": ids}]
        out = solve({"slots": slots, "cliques": cliques, "courses": courses})
        self.assertEqual(out["status"], "INFEASIBLE")
        self.assertEqual(out["conflicts"], {"teachers": [], "doubles": ["SCI"]})
        # Without the break the same double fits.
        slots, cliques = linked(days=1, periods=2)
        self.assertEqual(solve({"slots": slots, "cliques": cliques, "courses": courses})["status"], "OPTIMAL")


if __name__ == "__main__":
    unittest.main()
