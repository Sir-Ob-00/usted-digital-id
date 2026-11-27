import { fail, field, outcomes } from './core.js';
import { page, dateFilter } from '../validators/requests.js';

export function logsService({ db }) {
  const students = db.collection('students');
  const logs = db.collection('verification_logs');

  async function list(input) {
    const { from, to, checkpoint, verifier, outcome, number } = input.query;
    const filter = {};
    if (from || to) {
      filter.at = {};
      if (from) filter.at.$gte = dateFilter(from);
      if (to) filter.at.$lt = new Date(dateFilter(to).getTime() + 86_400_000);
      if (from && to && from > to) fail(400, 'Start date must precede the end date.');
    }
    if (checkpoint) {
      if (typeof checkpoint !== 'string' || checkpoint.length > 100) fail(400, 'Invalid checkpoint.');
      filter.checkpoint = checkpoint;
    }
    if (verifier) filter.verifier = field(verifier, 'Verifier username', 100).toLowerCase();
    if (outcome) {
      if (!outcomes.includes(outcome)) fail(400, 'Invalid outcome.');
      filter.outcome = outcome;
    }
    if (number) {
      const student = await students.findOne({ number: field(number, 'Student number', 40).toUpperCase() }, { projection: { _id: 1 } });
      if (!student) return ({ items: [], totals: {}, more: false });
      filter.studentId = student._id;
    }
    const offset = (page(input.query) - 1) * 25;
    const [report] = await logs.aggregate([
      { $match: filter }, { $sort: { at: -1, _id: -1 } },
      { $facet: {
        items: [{ $skip: offset }, { $limit: 26 }, { $lookup: {
          from: 'students', localField: 'studentId', foreignField: '_id',
          pipeline: [{ $project: { number: 1 } }], as: 'identity'
        } }, { $project: {
          at: 1, checkpoint: 1, verifier: 1, outcome: 1, studentId: 1, number: { $first: '$identity.number' }
        } }],
        totals: [{ $group: { _id: '$outcome', count: { $sum: 1 } } }]
      } }
    ]).toArray();
    return ({ items: report.items.slice(0, 25), more: report.items.length > 25,
      totals: Object.fromEntries(report.totals.map(item => [item._id, item.count])) });
  }

  return { list };
}
