import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import {
  DRIVE_ID_RE,
  UA,
  assertSafePublicUrl,
  extractDriveInfo,
  getDriveApiKey,
  listSingleDriveFolder,
  normalizeInputUrl,
  scanGenericUrl,
} from '../netlify/functions/_lib/scanner.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const PUBLIC_DIR = path.join(ROOT, 'public');

const app = express();
const PORT = Number(process.env.PORT) || 3456;

app.use(express.json({ limit: '1mb' }));

// Root link scan (returns root photos + ALL direct subfolders for recursive BFS scanning)
async function handleScanLink(req, res) {
  try {
    const rawUrl = normalizeInputUrl(req.body?.url || '');
    if (!rawUrl) {
      return res.status(400).json({ error: 'Paste a Google Drive, Dropbox, or public photo link first.' });
    }

    const driveInfo = extractDriveInfo(rawUrl);

    if (driveInfo?.kind === 'file') {
      const id = driveInfo.id;
      return res.json({
        folderId: id,
        folderName: 'Google Drive Photo',
        mode: 'drive-single',
        files: [
          {
            id,
            name: `drive_${id.slice(0, 8)}.jpg`,
            mimeType: 'image/jpeg',
            size: null,
            modifiedTime: null,
            subfolder: null,
            thumbUrl: `/api/drive/thumb/${encodeURIComponent(id)}?w=1200`,
            fullUrl: `/api/drive/thumb/${encodeURIComponent(id)}?w=2048`,
            downloadUrl: `/api/drive/download/${encodeURIComponent(id)}?name=drive_${id.slice(0, 8)}.jpg`,
            source: 'drive',
          },
        ],
        subfolders: [],
        mayBeTruncated: false,
        note: null,
      });
    }

    if (driveInfo?.kind === 'folder') {
      const rootResult = await listSingleDriveFolder(driveInfo.id, null);
      if (rootResult.files.length === 0 && rootResult.subfolders.length === 0) {
        return res.status(404).json({
          error:
            'No accessible photos or subfolders found in this Google Drive link. Make sure sharing is set to "Anyone with the link (Viewer)".',
          folderId: driveInfo.id,
        });
      }
      return res.json(rootResult);
    }

    const webResult = await scanGenericUrl(rawUrl);
    return res.json(webResult);
  } catch (err) {
    console.error('Link scan error:', err.message);
    res.status(err.status || 500).json({ error: err.message || 'Failed to scan that link.' });
  }
}

app.post('/api/scan-link', handleScanLink);
app.post('/api/drive/folder', handleScanLink);

// Single subfolder scan for recursive BFS traversal
app.post('/api/scan-folder', async (req, res) => {
  try {
    const folderId = String(req.body?.folderId || '').trim();
    const folderPath = req.body?.folderPath ? String(req.body.folderPath).trim().slice(0, 240) : null;
    if (!DRIVE_ID_RE.test(folderId)) {
      return res.status(400).json({ error: 'Invalid folder ID.' });
    }
    const result = await listSingleDriveFolder(folderId, folderPath);
    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Could not scan subfolder.' });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, hasApiKey: Boolean(getDriveApiKey()) });
});

app.get('/api/demo', (_req, res) => {
  const demoPhotos = [
    { id: 'demo-01', name: 'DSC_0412_rooftop_toast.jpg', file: '/demo/DSC_0412_rooftop_toast.jpg', subfolder: 'Golden Hour', size: 846000 },
    { id: 'demo-02', name: 'DSC_0419_courtyard_portrait.jpg', file: '/demo/DSC_0419_courtyard_portrait.jpg', subfolder: 'Golden Hour', size: 836000 },
    { id: 'demo-04', name: 'DSC_0433_acoustic_corner.jpg', file: '/demo/DSC_0433_acoustic_corner.jpg', subfolder: 'Golden Hour', size: 894000 },
    { id: 'demo-07', name: 'DSC_0457_golden_bougainvillea.jpg', file: '/demo/DSC_0457_golden_bougainvillea.jpg', subfolder: 'Golden Hour', size: 822000 },
    { id: 'demo-03', name: 'DSC_0428_marigold_duo.jpg', file: '/demo/DSC_0428_marigold_duo.jpg', subfolder: 'Courtyard Dinner', size: 866000 },
    { id: 'demo-05', name: 'DSC_0441_candlelight_dinner.jpg', file: '/demo/DSC_0441_candlelight_dinner.jpg', subfolder: 'Courtyard Dinner', size: 838000 },
    { id: 'demo-09', name: 'DSC_0471_table_setting.jpg', file: '/demo/DSC_0471_table_setting.jpg', subfolder: 'Courtyard Dinner', size: 995000 },
    { id: 'demo-06', name: 'DSC_0450_twilight_terrace.jpg', file: '/demo/DSC_0450_twilight_terrace.jpg', subfolder: 'Night Send-Off', size: 738000 },
    { id: 'demo-08', name: 'DSC_0464_family_blessings.jpg', file: '/demo/DSC_0464_family_blessings.jpg', subfolder: 'Night Send-Off', size: 877000 },
    { id: 'demo-10', name: 'DSC_0488_sparklers_sendoff.jpg', file: '/demo/DSC_0488_sparklers_sendoff.jpg', subfolder: 'Night Send-Off', size: 792000 },
  ]
    .filter((p) => fs.existsSync(path.join(PUBLIC_DIR, p.file)))
    .map((p) => ({
      ...p,
      mimeType: 'image/jpeg',
      thumbUrl: p.file,
      fullUrl: p.file,
      downloadUrl: p.file,
      source: 'demo',
    }));

  const sampleSelfies = [
    { id: 'maya', name: 'Maya', avatar: '/demo/selfie_maya.jpg' },
    { id: 'arjun', name: 'Arjun', avatar: '/demo/selfie_arjun.jpg' },
    { id: 'elena', name: 'Elena', avatar: '/demo/selfie_elena.jpg' },
  ].filter((s) => fs.existsSync(path.join(PUBLIC_DIR, s.avatar)));

  res.json({
    folderName: 'Udaipur Courtyard Reception (Sample)',
    folderId: 'demo-courtyard-2026',
    mode: 'demo',
    files: demoPhotos,
    subfolders: [
      { id: 'demo-golden', name: 'Golden Hour' },
      { id: 'demo-dinner', name: 'Courtyard Dinner' },
      { id: 'demo-night', name: 'Night Send-Off' },
    ],
    sampleSelfies,
  });
});

app.get('/api/proxy/image', async (req, res) => {
  const rawUrl = String(req.query.url || '');
  const isDownload = req.query.download === '1';
  const safeName = String(req.query.name || 'photo.jpg').replace(/[^\w.\- ()]/g, '_');

  try {
    const safeUrl = await assertSafePublicUrl(rawUrl);
    const response = await fetch(safeUrl, {
      headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' },
      redirect: 'follow',
    });
    const contentType = response.headers.get('content-type') || '';
    if (!response.ok || !contentType.startsWith('image/')) {
      return res.status(404).json({ error: 'Upstream URL did not return an image.' });
    }
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > 30 * 1024 * 1024) {
      return res.status(413).json({ error: 'Image too large to proxy.' });
    }
    res.setHeader('Content-Type', contentType);
    if (isDownload) {
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buf);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Blocked image URL.' });
  }
});

app.get('/api/drive/thumb/:id', async (req, res) => {
  const { id } = req.params;
  if (!DRIVE_ID_RE.test(id)) return res.status(400).json({ error: 'Invalid file ID' });

  const width = Math.min(Math.max(Number(req.query.w) || 900, 200), 2400);
  const candidates = [
    `https://lh3.googleusercontent.com/d/${encodeURIComponent(id)}=w${width}`,
    `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w${width}`,
  ];

  for (const upstream of candidates) {
    try {
      const response = await fetch(upstream, { headers: { 'User-Agent': UA }, redirect: 'follow' });
      const contentType = response.headers.get('content-type') || '';
      if (response.ok && contentType.startsWith('image/')) {
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'no-store');
        return res.send(Buffer.from(await response.arrayBuffer()));
      }
    } catch {
      // try next
    }
  }
  res.status(404).json({ error: 'Could not load image thumbnail from Google Drive.' });
});

app.get('/api/drive/download/:id', async (req, res) => {
  const { id } = req.params;
  if (!DRIVE_ID_RE.test(id)) return res.status(400).json({ error: 'Invalid file ID' });

  const safeName = String(req.query.name || `${id}.jpg`).replace(/[^\w.\- ()]/g, '_');
  const directDownloadUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
  if (/\.(mp4|mov|m4v|webm|mkv|avi|3gp|wmv|flv)$/i.test(safeName)) {
    return res.redirect(302, directDownloadUrl);
  }
  const apiKey = getDriveApiKey();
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
      const response = await fetch(upstream, { headers: { 'User-Agent': UA }, redirect: 'follow' });
      const contentType = response.headers.get('content-type') || '';
      if (response.ok && !contentType.includes('text/html')) {
        res.setHeader('Content-Type', contentType || 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
        res.setHeader('Cache-Control', 'no-store');
        return res.send(Buffer.from(await response.arrayBuffer()));
      }
    } catch {
      // try fallback
    }
  }
  res.status(404).json({ error: 'Could not download file from Google Drive.' });
});

if (fs.existsSync(DIST_DIR)) app.use(express.static(DIST_DIR));
app.use(express.static(PUBLIC_DIR));

app.get('*', (_req, res) => {
  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) return res.sendFile(indexHtml);
  res.status(503).send('FramePull frontend is not built yet. Run `npm run build`.');
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`FramePull server listening on http://localhost:${PORT}`);
});
