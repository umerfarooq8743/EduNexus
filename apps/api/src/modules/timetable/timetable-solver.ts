import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';

export interface SolverSlot {
  id: string;
  day: number;
  index: number;
  /** The lesson right after this one with no break between (double periods use such pairs). */
  next: string | null;
}
export interface SolverCourse {
  id: string;
  section: string;
  teacher: string | null;
  demand: number;
  lab: boolean;
  slots: string[];
  /** Most sessions a day; a double period counts as one session. */
  maxPerDay: number;
  /** Double periods a week (each is two of the `demand` lessons). */
  doubles: number;
}
/** A teacher's availability rules (only teachers who have any). */
export interface SolverTeacher {
  id: string;
  unavailable: string[];
  avoid: string[];
  preferred: string[];
  maxPerDay: number | null;
  maxPerWeek: number | null;
}
export interface SolverProblem {
  timeLimitSeconds: number;
  slots: SolverSlot[];
  cliques: string[][];
  labRooms: number;
  courses: SolverCourse[];
  teachers: SolverTeacher[];
}
export interface SolverAnswer {
  status: 'OPTIMAL' | 'FEASIBLE' | 'INFEASIBLE' | 'MODEL_INVALID' | 'UNKNOWN' | 'ERROR';
  objective: number | null;
  wallTimeMs: number;
  lessons: { course: string; slot: string }[];
  /** When INFEASIBLE: teachers whose rules and courses whose double periods are part of the reason. */
  conflicts?: { teachers: string[]; doubles: string[] };
  error?: string;
}

export class SolverUnavailableError extends Error {}

/**
 * Runs the OR-Tools CP-SAT model in `services/timetable-solver/solver.py` as a child process:
 * JSON in on stdin, JSON out on stdout. The solver is deterministic constraint programming;
 * no LLM is involved in building a timetable.
 */
@Injectable()
export class TimetableSolver {
  private readonly logger = new Logger(TimetableSolver.name);

  constructor(@Inject(ENV) private readonly env: Env) {}

  private repoRoot(): string {
    // apps/api (dev, tests, dist) → repository root
    let dir = process.cwd();
    for (let i = 0; i < 4; i++) {
      if (existsSync(path.join(dir, 'services', 'timetable-solver', 'solver.py'))) return dir;
      dir = path.dirname(dir);
    }
    return path.resolve(process.cwd(), '..', '..');
  }

  paths() {
    const root = this.repoRoot();
    const script = this.env.TIMETABLE_SOLVER_SCRIPT ?? path.join(root, 'services', 'timetable-solver', 'solver.py');
    const venv = path.join(root, 'services', 'timetable-solver', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    const python = this.env.TIMETABLE_SOLVER_PYTHON ?? (existsSync(venv) ? venv : process.platform === 'win32' ? 'python' : 'python3');
    return { script, python };
  }

  async solve(problem: SolverProblem): Promise<SolverAnswer> {
    const { script, python } = this.paths();
    if (!existsSync(script)) throw new SolverUnavailableError('The timetable solver script is missing.');
    return new Promise<SolverAnswer>((resolve, reject) => {
      const child = spawn(python, [script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      let out = '';
      let err = '';
      const timer = setTimeout(() => child.kill(), (problem.timeLimitSeconds + 30) * 1000);
      child.stdout.on('data', (d: Buffer) => (out += d.toString()));
      child.stderr.on('data', (d: Buffer) => (err += d.toString()));
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(new SolverUnavailableError(`The timetable solver could not start (${e.message}). Install it with: python -m venv services/timetable-solver/.venv and pip install -r services/timetable-solver/requirements.txt.`));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        try {
          const answer = JSON.parse(out) as SolverAnswer;
          if (answer.status === 'ERROR' && /No module named 'ortools'/.test(answer.error ?? '')) {
            reject(new SolverUnavailableError('OR-Tools is not installed for the timetable solver. Run: pip install -r services/timetable-solver/requirements.txt inside its virtual environment.'));
            return;
          }
          resolve(answer);
        } catch {
          if (/No module named 'ortools'/.test(err)) {
            reject(new SolverUnavailableError('OR-Tools is not installed for the timetable solver. Run: pip install -r services/timetable-solver/requirements.txt inside its virtual environment.'));
            return;
          }
          this.logger.error(`Timetable solver exited with code ${code}: ${err.slice(0, 500)}`);
          reject(new Error('The timetable solver failed unexpectedly.'));
        }
      });
      // A solver that exits before reading its input (wrong interpreter, missing module) makes this write fail
      // with EPIPE/EOF; without a handler that error would crash the whole API. 'close' reports the failure.
      child.stdin.on('error', () => undefined);
      child.stdin.end(JSON.stringify(problem));
    });
  }
}
