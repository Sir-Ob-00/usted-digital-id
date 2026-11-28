import { fail, field, objectId, statuses } from '../services/core.js';

export const halls = ['Opoku Ware', 'Atwima', 'Autonomy'];
export const columns = ['number', 'name', 'programme', 'status'];
export const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function id(value) {
  return objectId(value) ?? fail(400, 'Invalid record ID.');
}
export function profile(body) {
  const { number, name, programme, status } = body ?? {};
  if (!statuses.includes(status)) fail(400, 'Choose a valid enrolment status.');
  const normalized = field(number, 'Student number', 40).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9/-]*$/.test(normalized)) fail(400, 'Student number may contain letters, digits, slashes and hyphens.');
  const value = { number: normalized, name: field(name, 'Full name', 120), programme: field(programme, 'Programme or department', 120), status };
  // Optional metadata keeps old records, four-column CSVs and existing API clients compatible.
  for (const key of ['hall', 'campus', 'nationality']) {
    if (!Object.hasOwn(body, key)) continue;
    const text = body[key];
    if (text == null || text === '') value[key] = null;
    else {
      value[key] = field(text, key === 'hall' ? 'Hall' : key === 'campus' ? 'Campus' : 'Nationality', 100);
      if (key === 'hall' && !halls.includes(value[key])) fail(400, 'Choose Opoku Ware, Atwima or Autonomy.');
    }
  }
  if (Object.hasOwn(body, 'validityStartYear') || Object.hasOwn(body, 'validityEndYear')) {
    const start = body.validityStartYear, end = body.validityEndYear;
    if ((start == null || start === '') && (end == null || end === '')) {
      value.validityStartYear = value.validityEndYear = null;
    } else {
      const year = input => (typeof input === 'string' || Number.isInteger(input)) && /^[1-9]\d{3}$/.test(String(input));
      if (!year(start) || !year(end)) fail(400, 'Enter both Start year and End year as four-digit years.');
      if (Number(end) < Number(start)) fail(400, 'End year must be the same as or later than Start year.');
      value.validityStartYear = String(start);
      value.validityEndYear = String(end);
    }
  }
  return value;
}
export function page(query) {
  const value = Number(query.page ?? 1);
  if (!Number.isInteger(value) || value < 1 || value > 10000) fail(400, 'Invalid page.');
  return value;
}
export function dateFilter(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(400, 'Use a valid date.');
  const date = new Date(value + 'T00:00:00Z');
  if (isNaN(date) || date.toISOString().slice(0, 10) !== value) fail(400, 'Use a valid date.');
  return date;
}

