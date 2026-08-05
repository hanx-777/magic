import { getDb } from "@/lib/db";
import {
  recomputeAllStudents,
  recomputeStudentMastery,
} from "@/lib/knowledge-tracing/store";

const args = process.argv.slice(2);
const studentFlag = args.indexOf("--student");
const studentId = studentFlag >= 0 ? args[studentFlag + 1] : undefined;
const includeDisabled = args.includes("--include-disabled");
if (studentFlag >= 0 && !studentId) {
  throw new Error("--student requires a student id");
}

const db = getDb();
const count = studentId
  ? recomputeStudentMastery(studentId, db).length
  : recomputeAllStudents(db, includeDisabled);
console.log(
  JSON.stringify({
    studentId: studentId ?? null,
    includeDisabled,
    statesRecomputed: count,
  }),
);
