import { fail, field, passwordHash, roles } from './core.js';
import { escapeRegex, id, profile, page } from '../validators/requests.js';

export function accountsService({ db, client, clock }) {
  const students = db.collection('students');
  const accounts = db.collection('accounts');
  const config = db.collection('configuration');
  const adminAudit = db.collection('admin_audit');
  const audit = (input, target, action, session) => adminAudit.insertOne({
    at: new Date(clock()), actor: input.account._id, action, target
  }, { session });
  const transaction = work => client.withSession(session => session.withTransaction(() => work(session)));

  async function list(input) {
    const q = typeof input.query.q === 'string' ? input.query.q.trim().slice(0, 100) : '';
    const current = page(input.query);
    const records = await accounts.find({ username: { $regex: escapeRegex(q), $options: 'i' } })
      .project({ passwordHash: 0, version: 0 }).sort({ username: 1 }).skip((current - 1) * 25).limit(26).toArray();
    return ({ items: records.slice(0, 25), more: records.length > 25 });
  }
  async function saveAccount(input, target) {
    const { role, password, studentId, enabled } = input.body ?? {};
    const username = field(input.body?.username, 'Username', 100, 3).toLowerCase();
    if (!/^[a-z0-9_.@-]+$/.test(username) || !roles.includes(role) || typeof enabled !== 'boolean') fail(400, 'Enter a valid username, role and account state.');
    const data = { username, role, enabled, studentId: role === 'student' ? id(studentId) : null };
    if (!target || password) {
      if (typeof password !== 'string' || password.length < 12 || password.length > 128) fail(400, 'Use a password of 12–128 characters.');
      data.passwordHash = await passwordHash(password);
    }
    if (target?.equals(input.account._id) && (!enabled || role !== 'admin')) fail(400, 'Your signed-in administrator account must stay enabled.');
    const accountId = await transaction(async session => {
      // A shared write serializes changes that could otherwise leave no enabled administrators.
      await config.updateOne({ _id: 'accounts' }, { $inc: { version: 1 } }, { upsert: true, session });
      const actor = await accounts.findOne({ _id: input.account._id, enabled: true, role: 'admin', version: input.account.version }, { session });
      if (!actor) fail(403, 'Administrator access has changed.');
      if (data.studentId && !await students.findOne({ _id: data.studentId }, { session })) fail(400, 'Choose an existing student profile.');
      if (!target) {
        const result = await accounts.insertOne({ ...data, version: 1 }, { session });
        await audit(input, result.insertedId, 'account_created', session);
        return result.insertedId;
      }
      const result = await accounts.updateOne({ _id: target }, { $set: data, $inc: { version: 1 } }, { session });
      if (!result.matchedCount) fail(404, 'Account unavailable.');
      await audit(input, target, 'account_updated', session);
      return target;
    });
    return { id: accountId };
  }

  const create = input => saveAccount(input);
  const update = input => saveAccount(input, id(input.params.id));

  return { list, create, update };
}
