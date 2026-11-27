import { sendPhoto } from './photo.js';

export function controllers(service) {
  return {
    async card(req, res) {
      res.status(200).json(await service.card({ account: req.account }));
    },
    async photo(req, res) {
      sendPhoto(res, await service.photo({ account: req.account }));
    },
    async credential(req, res) {
      res.status(200).json(await service.credential({ account: req.account }));
    },
  };
}
