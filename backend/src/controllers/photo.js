import { fail } from '../services/core.js';
export function sendPhoto(res, student) {
  if (!student?.photo) fail(404, 'Photo unavailable.');
  res.type('image/jpeg').send(Buffer.from(student.photo.buffer));
}
