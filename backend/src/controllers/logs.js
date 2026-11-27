
export function controllers(service) {
  return {
    async list(req, res) {
      res.status(200).json(await service.list({ query: req.query }));
    },
  };
}
