export function controllers(service) {
  return {
    async get(_req, res) {
      res.status(200).json(await service.get());
    }
  };
}
