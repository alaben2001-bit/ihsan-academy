// Educational (tarbawi) levels: a per-group classification that is deliberately
// independent from points, ranks and memorization totals. No function in this
// module writes points, attendance or any existing learning record.
//
// The order below is the approved order: from the most complete state to the
// follow-up warning state. It is not a score and it must not trigger automatic
// changes.
export const EDUCATION_LEVELS = Object.freeze([
  { key: "hifz_ethics", rank: 1, label: "حفظ وأخلاق", description: "حفظ منتظم مع أخلاق ظاهرة" },
  { key: "ethics", rank: 2, label: "أخلاق", description: "أخلاق طيبة مع حاجة إلى متابعة الحفظ" },
  { key: "hifz", rank: 3, label: "حفظ", description: "حفظ جيد مع حاجة إلى متابعة الأخلاق" },
  { key: "new", rank: 4, label: "جديد", description: "طالب جديد تحتاج بدايته إلى تثبيت" },
  { key: "warning", rank: 5, label: "تحذير", description: "تصنيف متابعة تربوية وليس عقوبة تلقائية" }
]);

export const EDUCATION_LEVEL_KEYS = Object.freeze(EDUCATION_LEVELS.map(level => level.key));

const LEVEL_BY_KEY = new Map(EDUCATION_LEVELS.map(level => [level.key, level]));

export function isEducationLevelKey(value) {
  return LEVEL_BY_KEY.has(String(value || ""));
}

export function educationLevel(value) {
  return LEVEL_BY_KEY.get(String(value || "")) || null;
}

export function educationLevelLabel(value) {
  return educationLevel(value)?.label || "";
}

export function educationLevelRank(value) {
  return educationLevel(value)?.rank ?? null;
}

// Request identifiers make a write safe to retry. Clients generate one and keep
// it for every retry of the same action; the server derives one event id per
// student from it, so an offline replay can never duplicate or rewind a level.
export function normalizeEducationLevelRequestId(value) {
  const text = String(value || "").trim();
  return /^[A-Za-z0-9_-]{8,80}$/.test(text) ? text : "";
}

export function educationLevelEventId(requestId, studentId) {
  return "edu_level_evt:" + String(requestId) + ":" + String(studentId);
}

export function educationLevelRecordId(groupId, studentId) {
  return "edu_level:" + String(groupId) + ":" + String(studentId);
}

export function buildEducationLevelChange(options = {}) {
  const {
    requestId,
    groupId,
    studentId,
    studentName = "",
    currentLevelKey = null,
    targetLevelKey = null,
    source = "individual",
    reason = "",
    actorId = "",
    actorName = "",
    at = new Date().toISOString(),
    date = ""
  } = options;
  const normalizedRequestId = normalizeEducationLevelRequestId(requestId);
  if (!normalizedRequestId) throw new Error("invalid_education_level_request_id");
  if (!groupId || !studentId) throw new Error("invalid_education_level_target");
  const previous = currentLevelKey ? educationLevel(currentLevelKey) : null;
  if (currentLevelKey && !previous) throw new Error("invalid_current_education_level");
  const next = targetLevelKey ? educationLevel(targetLevelKey) : null;
  if (targetLevelKey && !next) throw new Error("invalid_education_level");
  const previousKey = previous?.key || null;
  const nextKey = next?.key || null;
  if (previousKey === nextKey) {
    return { changed: false, event_id: "", event: null, record_id: "", record: null };
  }
  const eventId = educationLevelEventId(normalizedRequestId, studentId);
  const recordId = educationLevelRecordId(groupId, studentId);
  const event = {
    id: eventId,
    request_id: normalizedRequestId,
    group_id: groupId,
    student_id: studentId,
    student_name: studentName,
    previous_level_key: previousKey,
    previous_level: previous?.rank ?? null,
    previous_level_label: previous?.label || "",
    new_level_key: nextKey,
    new_level: next?.rank ?? null,
    new_level_label: next?.label || "",
    source,
    reason,
    actor_id: actorId,
    actor_name: actorName,
    at,
    date
  };
  const record = next ? {
    id: recordId,
    group_id: groupId,
    student_id: studentId,
    student_name: studentName,
    level_key: next.key,
    level: next.rank,
    level_label: next.label,
    updated_at: at,
    updated_by: actorId,
    updated_by_name: actorName,
    source,
    request_id: normalizedRequestId
  } : null;
  return { changed: true, event_id: eventId, event, record_id: recordId, record };
}

// Counts are always derived from the stored current level records. Unassigned
// students are shown explicitly; they are never silently counted as "new".
export function summarizeEducationLevels(assignments = [], totalStudents = 0) {
  const counts = Object.fromEntries(EDUCATION_LEVELS.map(level => [level.key, 0]));
  let assigned = 0;
  for (const assignment of Array.isArray(assignments) ? assignments : []) {
    const key = assignment?.level_key || assignment?.level;
    if (isEducationLevelKey(key)) {
      counts[key] += 1;
      assigned += 1;
    }
  }
  const total = Math.max(Number(totalStudents) || 0, assigned);
  return {
    total,
    assigned,
    unassigned: Math.max(0, total - assigned),
    counts,
    levels: EDUCATION_LEVELS.map(level => ({ ...level, count: counts[level.key] }))
  };
}

// Deterministic bulk-by-count selection. It follows the same Arabic-name order
// used across the roster, skips students already at the target level, and never
// uses randomness. The UI previews exactly these students before writing.
export function selectStudentsByCount(students = [], count, currentLevelByStudent = {}, targetLevelKey = "") {
  const requested = Math.trunc(Number(count) || 0);
  if (requested <= 0 || !isEducationLevelKey(targetLevelKey)) return [];
  const size = Math.min(requested, 500);
  const eligible = (Array.isArray(students) ? students : []).filter(student => {
    if (!student?.id) return false;
    const current = currentLevelByStudent?.[student.id] || null;
    return current !== targetLevelKey;
  });
  eligible.sort((left, right) => {
    const byName = String(left.name || "").localeCompare(String(right.name || ""), "ar", { sensitivity: "base" });
    return byName || String(left.id).localeCompare(String(right.id));
  });
  return eligible.slice(0, size);
}

// Pure reducer used by the acceptance test to prove ordering, history and
// idempotency. The API keeps the same rules but persists them in D1.
export function applyEducationLevelChange(state = {}, change = null) {
  const current = { ...(state.current || {}) };
  const history = Array.isArray(state.history) ? state.history.slice() : [];
  const seen = state.seen instanceof Set ? new Set(state.seen) : new Set(Array.isArray(state.seen) ? state.seen : []);
  if (!change?.changed || !change.event) return { applied: false, duplicate: false, state: { ...state, current, history, seen } };
  if (seen.has(change.event_id)) return { applied: false, duplicate: true, state: { ...state, current, history, seen } };
  seen.add(change.event_id);
  if (change.record) current[change.event.student_id] = change.event.new_level_key;
  else delete current[change.event.student_id];
  history.unshift(change.event);
  return { applied: true, duplicate: false, state: { ...state, current, history, seen } };
}
