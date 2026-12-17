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


if __name__ == "__main__":
    unittest.main()
