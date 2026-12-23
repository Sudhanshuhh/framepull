import { DRIVE_ID_RE, UA } from './_lib/scanner.mjs';

export default async (req, context) => {
  const id = context.params?.id || '';
  if (!DRIVE_ID_RE.test(id)) {
    return Response.json({ error: 'Invalid file ID' }, { status: 400 });
  }

  const reqUrl = new URL(req.url);
  const width = Math.min(Math.max(Number(reqUrl.searchParams.get('w')) || 900, 200), 2048);
  const candidates = [
    `https://lh3.googleusercontent.com/d/${encodeURIComponent(id)}=w${width}`,
    `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w${width}`,
  ];

  for (const upstream of candidates) {
    try {
      const response = await fetch(upstream, {
        headers: { 'User-Agent': UA },
        redirect: 'follow',
      });
      const contentType = response.headers.get('content-type') || '';
      if (response.ok && contentType.startsWith('image/')) {
        const buf = await response.arrayBuffer();
        return new Response(buf, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Cache-Control': 'no-store',
          },
        });
      }
    } catch {
      // try next candidate
    }
  }

  return Response.json({ error: 'Could not load image thumbnail from Google Drive.' }, { status: 404 });
};

export const config = {
  path: '/api/drive/thumb/:id',
};
