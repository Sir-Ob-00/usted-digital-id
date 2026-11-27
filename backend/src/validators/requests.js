import { fail, field, objectId, statuses } from '../services/core.js';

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
  return { number: normalized, name: field(name, 'Full name', 120), programme: field(programme, 'Programme or department', 120), status };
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

