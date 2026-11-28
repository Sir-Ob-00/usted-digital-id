import { dateFilter } from '../validators/requests.js';

export function summaryService({ db, clock }) {
  const students = db.collection('students');
  const logs = db.collection('verification_logs');
  async function get() {
    const date = new Date(clock()).toISOString().slice(0, 10);
    const from = dateFilter(date);
    const to = new Date(from.getTime() + 86_400_000);
    const today = { at: { $gte: from, $lt: to } };
    const [totalStudents, activeStudents, verificationAttemptsToday, acceptedScansToday, latestAttempts] = await Promise.all([
      students.countDocuments({}),
      students.countDocuments({ status: 'Active' }),
      logs.countDocuments(today),
      logs.countDocuments({ ...today, outcome: 'accepted' }),
      logs.aggregate([
        { $sort: { at: -1, _id: -1 } }, { $limit: 6 },
        { $lookup: { from: 'students', localField: 'studentId', foreignField: '_id',
          pipeline: [{ $project: { number: 1 } }], as: 'identity' } },
        { $project: { at: 1, checkpoint: 1, verifier: 1, outcome: 1, number: { $first: '$identity.number' } } }
      ]).toArray()
    ]);
    return { totalStudents, activeStudents, verificationAttemptsToday, acceptedScansToday,
      day: { date, timezone: 'UTC', from, to }, latestAttempts };
  }
  return { get };
}
