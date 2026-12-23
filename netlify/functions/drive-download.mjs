import { DRIVE_ID_RE, getDriveApiKey, UA } from './_lib/scanner.mjs';

export default async (req, context) => {
  const id = context.params?.id || '';
  if (!DRIVE_ID_RE.test(id)) {
    return Response.json({ error: 'Invalid file ID' }, { status: 400 });
  }

  const reqUrl = new URL(req.url);
  const safeName = String(reqUrl.searchParams.get('name') || `${id}.jpg`).replace(/[^\w.\- ()]/g, '_');
  const isVideo = /\.(mp4|mov|m4v|webm|mkv|avi|3gp|wmv|flv)$/i.test(safeName);
  const apiKey = getDriveApiKey();

  const directDownloadUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;

  // Videos are often much larger than Netlify's 4.5 MB binary serverless response limit.
  // Redirect directly to Google Drive's download URL so the browser streams the full file cleanly.
  if (isVideo) {
    return Response.redirect(directDownloadUrl, 302);
  }

  const urls = apiKey
    ? [
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&key=${encodeURIComponent(apiKey)}`,
        directDownloadUrl,
      ]
    : [
        `https://lh3.googleusercontent.com/d/${encodeURIComponent(id)}=s0`,
        directDownloadUrl,
        `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`,
      ];

  for (const upstream of urls) {
    try {
      const response = await fetch(upstream, {
        headers: { 'User-Agent': UA },
        redirect: 'follow',
      });
      const contentType = response.headers.get('content-type') || '';
      const contentLength = Number(response.headers.get('content-length') || 0);
      if (response.ok && !contentType.includes('text/html')) {
        // Guard against buffering large files into serverless memory
        if (contentLength > 4.2 * 1024 * 1024) {
          return Response.redirect(directDownloadUrl, 302);
        }
        const buf = await response.arrayBuffer();
        if (buf.byteLength > 4.2 * 1024 * 1024) {
          return Response.redirect(directDownloadUrl, 302);
        }
        return new Response(buf, {
          status: 200,
          headers: {
            'Content-Type': contentType || 'application/octet-stream',
            'Content-Disposition': `attachment; filename="${safeName}"`,
            'Cache-Control': 'no-store',
          },
        });
      }
    } catch {
      // try fallback
    }
  }

  return Response.redirect(directDownloadUrl, 302);
};

export const config = {
  path: '/api/drive/download/:id',
};
