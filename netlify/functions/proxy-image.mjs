import { assertSafePublicUrl, UA } from './_lib/scanner.mjs';

export default async (req) => {
  const url = new URL(req.url);
  const rawUrl = url.searchParams.get('url') || '';
  const isDownload = url.searchParams.get('download') === '1';
  const safeName = (url.searchParams.get('name') || 'photo.jpg').replace(/[^\w.\- ()]/g, '_');

  try {
    const safeUrl = await assertSafePublicUrl(rawUrl);
    const response = await fetch(safeUrl, {
      headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' },
      redirect: 'follow',
    });
    const contentType = response.headers.get('content-type') || '';
    if (!response.ok || !contentType.startsWith('image/')) {
      return Response.json({ error: 'Upstream URL did not return an image.' }, { status: 404 });
    }
    const buf = await response.arrayBuffer();
    if (buf.byteLength > 4.2 * 1024 * 1024) {
      // Redirect browsers directly if exceeding serverless buffered payload cap
      return Response.redirect(safeUrl, 302);
    }

    const headers = {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    };
    if (isDownload) {
      headers['Content-Disposition'] = `attachment; filename="${safeName}"`;
    }
    return new Response(buf, { status: 200, headers });
  } catch (err) {
    return Response.json(
      { error: err.message || 'Blocked image URL.' },
      { status: err.status || 400 }
    );
  }
};

export const config = {
  path: '/api/proxy/image',
};
