import { sendPhoto } from './photo.js';

export function controllers(service) {
  return {
    async checkpoints(req, res) {
      res.status(200).json(await service.checkpoints());
    },
    async scan(req, res) {
      const result = await service.scan({ body: req.body, account: req.account, badScanBody: req.badScanBody });
      res.status(result.status).json(result.body);
    },
    async photo(req, res) {
      sendPhoto(res, await service.photo({ params: req.params, account: req.account }));
    },
  };
}
