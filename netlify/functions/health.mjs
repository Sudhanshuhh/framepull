import { getDriveApiKey } from './_lib/scanner.mjs';

export default async () => {
  return Response.json({ ok: true, hasApiKey: Boolean(getDriveApiKey()) });
};

export const config = {
  path: '/api/health',
};
