import { card, fail, objectId } from './core.js';
export function verificationService({ db, client, qr, checkpoints, clock }) {
  const students = db.collection('students');
  const logs = db.collection('verification_logs');
  const replay = db.collection('replay_prevention');
  return {
    checkpoints: () => checkpoints,
    async scan(input) {
      const checkpoint = checkpoints.includes(input.body?.checkpoint) ? input.body.checkpoint : null;
      const parsed = !input.badScanBody && checkpoint ? await qr.inspect(input.body?.token) : null;
      const at = new Date(clock());
      const result = await client.withSession(session => session.withTransaction(async () => {
        let outcome = 'invalid';
        let student;
        if (parsed && parsed.issuedAt <= clock()) {
          if (clock() >= parsed.expiresAt) {
            outcome = 'expired';
          } else {
            // Serialize the current-status check with administrative updates to this profile.
            student = await students.findOneAndUpdate({ _id: parsed.studentId, status: 'Active' },
              { $inc: { verificationVersion: 1 } }, { session });
            if (clock() >= parsed.expiresAt) {
              outcome = 'expired';
            } else if (student) {
              const consumption = await replay.updateOne({ _id: parsed.jti },
                { $setOnInsert: { expiresAt: new Date(parsed.expiresAt) } }, { upsert: true, session });
              outcome = clock() >= parsed.expiresAt ? 'expired' :
                consumption.upsertedCount ? 'accepted' : 'already_used';
            } else {
              const current = await students.findOne({ _id: parsed.studentId }, { session });
              outcome = current?.status === 'Suspended' ? 'suspended' : 'inactive';
            }
          }
        }
        const record = {
          at, checkpoint, outcome, verifier: input.account.username, verifierId: input.account._id,
          studentId: parsed?.studentId ?? null
        };
        const { insertedId } = await logs.insertOne(record, { session });
        return { outcome, attemptId: insertedId, student: outcome === 'accepted' ? card(student) : undefined };
      }));
      return { status: checkpoint ? 200 : 400, body: { ...result, ...(checkpoint ? {} : { error: 'Choose a valid checkpoint.' }) } };
    },
    async photo(input) {
      const record = await logs.findOne({ _id: objectId(input.params.id), verifierId: input.account._id,
        outcome: 'accepted', at: { $gt: new Date(clock() - 60_000) } });
      if (!record) fail(404, 'Photo unavailable.');
      return students.findOne({ _id: record.studentId, status: 'Active' });
    }
  };
}
