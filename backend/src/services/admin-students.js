import { card, fail } from './core.js';
import { parse } from 'csv-parse/sync';
import sharp from 'sharp';
import { columns, escapeRegex, id, profile, page } from '../validators/requests.js';

export function adminStudentsService({ db, client, clock }) {
  const students = db.collection('students');
  const adminAudit = db.collection('admin_audit');
  const audit = (input, target, action, session) => adminAudit.insertOne({
    at: new Date(clock()), actor: input.account._id, action, target
  }, { session });
  const transaction = work => client.withSession(session => session.withTransaction(() => work(session)));

  async function list(input) {
    const q = typeof input.query.q === 'string' ? input.query.q.trim().slice(0, 120) : '';
    const regex = { $regex: escapeRegex(q), $options: 'i' };
    const filter = q ? { $or: columns.slice(0, 3).map(key => ({ [key]: regex })) } : {};
    const current = page(input.query);
    const records = await students.find(filter).project({ photo: 0 }).sort({ number: 1 })
      .skip((current - 1) * 25).limit(26).toArray();
    const photos = await students.find({ _id: { $in: records.slice(0, 25).map(record => record._id) }, photo: { $exists: true } })
      .project({ _id: 1 }).toArray();
    const withPhoto = new Set(photos.map(record => String(record._id)));
    return ({ items: records.slice(0, 25).map(record => ({ ...card(record), hasPhoto: withPhoto.has(String(record._id)) })), more: records.length > 25 });
  }

  async function create(input) {
    const value = profile(input.body);
    const inserted = await transaction(async session => {
      const result = await students.insertOne(value, { session });
      await audit(input, result.insertedId, 'student_created', session);
      return result.insertedId;
    });
    return { id: inserted };
  }

  async function update(input) {
    const target = id(input.params.id);
    const value = profile(input.body);
    await transaction(async session => {
      const result = await students.updateOne({ _id: target }, { $set: value }, { session });
      if (!result.matchedCount) fail(404, 'Student record unavailable.');
      await audit(input, target, 'student_updated', session);
    });
    return;
  }

  async function photo(input) {
    const record = await students.findOne({ _id: id(input.params.id) });
    if (!record?.photo) fail(404, 'Photo unavailable.');
    return record;
  }

  async function savePhoto(input) {
    const target = id(input.params.id);
    const encoded = input.body?.image;
    if (typeof encoded !== 'string' || encoded.length > 2_800_000 ||
        !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(encoded)) fail(400, 'Upload a JPEG, PNG or WebP under 2 MB.');
    let photo;
    try {
      const image = sharp(Buffer.from(encoded.split(',')[1], 'base64'), { limitInputPixels: 16_000_000 });
      if (!['jpeg', 'png', 'webp'].includes((await image.metadata()).format)) fail(400, 'Unsupported photograph.');
      photo = await image.rotate().resize(640, 640, { fit: 'inside', withoutEnlargement: true }).jpeg().toBuffer();
    } catch {
      fail(400, 'Photograph could not be read.');
    }
    await transaction(async session => {
      if (!(await students.updateOne({ _id: target }, { $set: { photo } }, { session })).matchedCount) fail(404, 'Student record unavailable.');
      await audit(input, target, 'student_photo_updated', session);
    });
    return;
  }

  async function importCsv(input) {
    const csv = input.body?.csv;
    if (typeof csv !== 'string' || csv.length > 256_000) fail(400, 'Choose a CSV file under 256 KB.');
    let rows;
    try {
      rows = parse(csv, { bom: true, relax_column_count: true, info: true });
    } catch (error) {
      fail(400, 'Malformed CSV near line ' + (error.lines ?? 1) + '.');
    }
    const header = rows.shift()?.record ?? [];
    if (header.length !== columns.length || new Set(header).size !== columns.length ||
        !columns.every(column => header.includes(column))) fail(400, 'CSV headers must be number,name,programme,status.');
    if (!rows.length || rows.length > 500) fail(400, 'Include 1 to 500 student rows.');
    const errors = [];
    let imported = 0;
    for (const { record, info } of rows) {
      if (record.every(value => !value.trim())) continue;
      let value;
      try {
        if (record.length !== header.length) fail(400, 'Expected four columns.');
        value = profile(Object.fromEntries(header.map((key, index) => [key, record[index]])));
        await transaction(async session => {
          const result = await students.insertOne(value, { session });
          await audit(input, result.insertedId, 'student_imported', session);
        });
        imported++;
      } catch (error) {
        errors.push({
          row: info.lines,
          error: error.code === 11000 ? 'Student number already exists.' :
            error.status === 400 ? error.message : 'Record could not be saved. Search for its student number before retrying.'
        });
      }
    }
    return ({ imported, errors });
  }

  return { list, create, update, photo, savePhoto, importCsv };
}
