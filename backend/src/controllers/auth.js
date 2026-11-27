export function controllers(service, { cookie, cookieOptions }) {
  return {
    async login(req, res) {
      const { raw, maxAge, role } = await service.login({ body: req.body, headers: req.headers });
      res.cookie(cookie, raw, { ...cookieOptions, maxAge }).json({ role });
    },
    me: (req, res) => res.json({ role: req.account.role, username: req.account.username }),
    async logout(req, res) {
      await service.logout({ sessionId: req.sessionId });
      res.clearCookie(cookie, cookieOptions).sendStatus(204);
    }
  };
}
