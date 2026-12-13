/**
 * Helpers for review before submit (sdks/SPEC.md, Review helpers). They read only the review's own
 * fields and call nothing, so a partner can answer every open field before approving, which the
 * API otherwise refuses with `422 missing_fields`. They catch only empty answers: the API also
 * refuses, with the same 422, an answer it can't use, such as text that still holds a blank to fill
 * in, like `[your title]`, or a date it can't read.
 */
import type { Review, ReviewEdit, ReviewField } from "./generated/types.js";

/** The fields Tsenta couldn't answer (`needsAnswer: true`), in form order. Each needs an edit to approve. */
export function openFields(review: Review): ReviewField[] {
  return review.fields.filter((field) => field.needsAnswer);
}

/**
 * The fields the API would still count as unanswered, in form order: the open fields no edit
 * answers, and the required, editable fields an edit empties. Approving needs none left. An edit
 * answers its `fieldId` only when its value isn't empty, as the API counts it: `null`, a string of
 * only whitespace (what `trim()` removes, as the API runs it), an empty list, or a list with no
 * string that has a non-space character is no answer, while a number or a boolean (`0`, `false`
 * included) is one. When edits repeat a field, which the API refuses, the last one counts.
 */
export function unansweredFields(review: Review, edits: readonly ReviewEdit[] = []): ReviewField[] {
  const values = new Map(edits.map((edit) => [edit.fieldId, edit.value]));
  const isEdited = (field: ReviewField) => field.required && field.editable && values.has(field.fieldId);
  return review.fields.filter((field) => (field.needsAnswer || isEdited(field)) && isEmptyValue(values.get(field.fieldId)));
}

/** Whether a value is no answer, as the API reads one: missing, null, blank, or a list with nothing in it but blanks. */
function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  if (typeof value === "string") {
    return value.trim() === "";
  }
  if (Array.isArray(value)) {
    return value.every((item) => typeof item !== "string" || item.trim() === "");
  }
  return false;
}
