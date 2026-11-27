export async function indexes(db) {
  await Promise.all([
    db.collection('students').createIndexes([
      { key: { number: 1 }, unique: true, name: 'student_number' },
      { key: { status: 1 }, name: 'student_status' }
    ]),
    db.collection('accounts').createIndexes([
      { key: { username: 1 }, unique: true, name: 'login_name' },
      { key: { studentId: 1 }, unique: true, partialFilterExpression: { studentId: { $type: 'objectId' } }, name: 'one_student_account' }
    ]),
    db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection('replay_prevention').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection('verification_logs').createIndexes([
      { key: { at: -1, _id: -1 }, name: 'time' },
      ...['checkpoint', 'verifier', 'outcome', 'studentId'].map(field => ({
        key: { [field]: 1, at: -1 }, name: field + '_time'
      }))
    ])
  ]);
}
