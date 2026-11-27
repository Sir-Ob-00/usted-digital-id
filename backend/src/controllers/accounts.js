
export function controllers(service) {
  return {
    async list(req, res) {
      res.status(200).json(await service.list({ query: req.query }));
    },
    async create(req, res) {
      res.status(201).json(await service.create({ body: req.body, account: req.account }));
    },
    async update(req, res) {
      res.status(200).json(await service.update({ body: req.body, params: req.params, account: req.account }));
    },
  };
}
