import { card, fail } from './core.js';
import QRCode from 'qrcode';
export function studentService({ db, qr, clock }) {
  const students = db.collection('students');
  async function ownStudent(input) {
    const student = await students.findOne({ _id: input.account.studentId });
    if (!student) fail(404, 'Student record unavailable.');
    return student;
  }
  return {
    card: async input => card(await ownStudent(input)),
    photo: ownStudent,
    async credential(input) {
      const student = await ownStudent(input);
      if (student.status !== 'Active') fail(403, 'Your enrolment status is ' + student.status + '.');
      const { token, expiresAt } = await qr.issue(student._id);
      const image = await QRCode.toDataURL(token, { width: 320, margin: 4, errorCorrectionLevel: 'M' });
      return ({ image, expiresAt, serverTime: clock() });
    }
  };
}
