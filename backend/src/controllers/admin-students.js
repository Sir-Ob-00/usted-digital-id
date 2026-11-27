import { sendPhoto } from './photo.js';

export function controllers(service) {
  return {
    async list(req, res) {
      res.status(200).json(await service.list({ query: req.query }));
    },
    async create(req, res) {
      res.status(201).json(await service.create({ body: req.body, account: req.account }));
    },
    async update(req, res) {
      await service.update({ body: req.body, params: req.params, account: req.account });
      res.sendStatus(204);
    },
    async photo(req, res) {
      sendPhoto(res, await service.photo({ params: req.params }));
    },
    async savePhoto(req, res) {
      await service.savePhoto({ body: req.body, params: req.params, account: req.account });
      res.sendStatus(204);
    },
    async importCsv(req, res) {
      res.status(200).json(await service.importCsv({ body: req.body, account: req.account }));
    },
  };
}
