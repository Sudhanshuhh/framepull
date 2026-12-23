import dns from 'node:dns/promises';
import net from 'node:net';

export const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{10,120}$/;
export const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)(?:$|[?#])/i;
export const VIDEO_EXT_RE = /\.(mp4|mov|m4v|webm|mkv|avi|3gp|wmv|flv)(?:$|[?#])/i;

export const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function getDriveApiKey() {
  try {
    if (typeof Netlify !== 'undefined' && Netlify.env?.get) {
      return Netlify.env.get('GOOGLE_DRIVE_API_KEY') || '';
    }
  } catch {
    // ignore outside Netlify runtime
  }
  return process.env.GOOGLE_DRIVE_API_KEY || '';
}

export function isUnsafeIp(ip = '') {
  const family = net.isIP(ip);
  if (family === 4) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (family === 6) {
    const norm = ip.toLowerCase();
    if (norm === '::1' || norm === '::') return true;
    if (norm.startsWith('fc') || norm.startsWith('fd')) return true;
    if (norm.startsWith('fe80') || norm.startsWith('ff')) return true;
    if (norm.startsWith('::ffff:')) {
      return isUnsafeIp(norm.replace('::ffff:', ''));
    }
    return false;
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl).trim());
  } catch {
    const err = new Error('Please paste a valid link starting with https://');
    err.status = 400;
    throw err;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    const err = new Error('Only http:// and https:// links are supported.');
    err.status = 400;
    throw err;
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    const err = new Error('Non-standard ports are blocked for security.');
    err.status = 400;
    throw err;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    const err = new Error('Local or internal addresses cannot be scanned.');
    err.status = 400;
    throw err;
  }

  if (net.isIP(host)) {
    if (isUnsafeIp(host)) {
      const err = new Error('Private IP addresses cannot be scanned.');
      err.status = 400;
      throw err;
    }
    return parsed.toString();
  }

  let addresses = [];
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    const err = new Error(`Could not resolve host "${host}". Check the link and try again.`);
    err.status = 400;
    throw err;
  }

  if (!addresses.length || addresses.some((a) => isUnsafeIp(a.address))) {
    const err = new Error('That link resolves to a restricted network address.');
    err.status = 400;
    throw err;
  }

  return parsed.toString();
}

export function normalizeInputUrl(raw = '') {
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  if (DRIVE_ID_RE.test(trimmed)) {
    return `https://drive.google.com/drive/folders/${trimmed}`;
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}\//i.test(trimmed)) return `https://${trimmed}`;
  return trimmed;
}

export function extractDriveInfo(input = '') {
  const trimmed = String(input).trim();
  if (!trimmed) return null;
  if (DRIVE_ID_RE.test(trimmed)) return { kind: 'folder', id: trimmed };

  const folderPatterns = [
    /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([a-zA-Z0-9_-]{10,120})/,
    /drive\.google\.com\/.*?[?&]id=([a-zA-Z0-9_-]{10,120})/,
  ];
  for (const re of folderPatterns) {
    const match = trimmed.match(re);
    if (match && match[1]) return { kind: 'folder', id: match[1] };
  }

  const fileMatch = trimmed.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]{10,120})/);
  if (fileMatch && fileMatch[1]) return { kind: 'file', id: fileMatch[1] };
  return null;
}

export function isLikelyImage(name = '', mimeType = '') {
  if (mimeType && mimeType.startsWith('image/')) return true;
  return IMAGE_EXT_RE.test(name);
}

export function isLikelyVideo(name = '', mimeType = '') {
  if (mimeType && mimeType.startsWith('video/')) return true;
  return VIDEO_EXT_RE.test(name);
}

const NON_MEDIA_EXT_RE = /\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z|tar|gz|txt|csv|json|xml|mp3|wav|m4a|aac|flac|psd|ai|indd)$/i;

export function decodeHtmlEntities(str = '') {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function cleanFileName(raw = '') {
  return decodeHtmlEntities(raw)
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\\//g, '/')
    .trim();
}

export function deriveFilenameFromUrl(urlStr, fallbackIdx = 1) {
  try {
    const u = new URL(urlStr);
    const seg = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
    if (seg && seg.length <= 120) {
      if (IMAGE_EXT_RE.test(seg)) return seg;
      return `${seg.replace(/[^\w.-]/g, '_')}.jpg`;
    }
  } catch {
    // ignore
  }
  return `photo_${String(fallbackIdx).padStart(3, '0')}.jpg`;
}

function inferVideoMime(name = '') {
  const lower = name.toLowerCase();
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.avi')) return 'video/x-msvideo';
  if (lower.endsWith('.m4v')) return 'video/x-m4v';
  return 'video/mp4';
}

function makeDriveMedia(id, name, subfolder = null, extra = {}) {
  const safeName = (name || `${id}.jpg`).trim();
  const isVideo = isLikelyVideo(safeName, extra.mimeType);
  return {
    id,
    name: safeName,
    mediaType: isVideo ? 'video' : 'image',
    mimeType:
      extra.mimeType ||
      (isVideo
        ? inferVideoMime(safeName)
        : safeName.toLowerCase().endsWith('.png')
          ? 'image/png'
          : safeName.toLowerCase().endsWith('.webp')
            ? 'image/webp'
            : 'image/jpeg'),
    size: extra.size ?? null,
    modifiedTime: extra.modifiedTime ?? null,
    width: extra.width ?? null,
    height: extra.height ?? null,
    subfolder: subfolder || null,
    thumbUrl: `/api/drive/thumb/${encodeURIComponent(id)}?w=900`,
    fullUrl: `/api/drive/thumb/${encodeURIComponent(id)}?w=2048`,
    previewUrl: isVideo ? `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview` : null,
    downloadUrl: `/api/drive/download/${encodeURIComponent(id)}?name=${encodeURIComponent(safeName)}`,
    source: 'drive',
  };
}

function makeProxiedMediaItem(id, rawUrl, name, source = 'web') {
  const safeName = (name || deriveFilenameFromUrl(rawUrl)).replace(/[^\w.\- ()]/g, '_');
  const isVideo = isLikelyVideo(safeName) || VIDEO_EXT_RE.test(rawUrl);
  const encodedUrl = encodeURIComponent(rawUrl);
  const encodedName = encodeURIComponent(safeName);
  return {
    id,
    name: safeName,
    mediaType: isVideo ? 'video' : 'image',
    mimeType: isVideo
      ? inferVideoMime(safeName)
      : safeName.toLowerCase().endsWith('.png')
        ? 'image/png'
        : safeName.toLowerCase().endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg',
    size: null,
    modifiedTime: null,
    subfolder: null,
    thumbUrl: isVideo ? null : `/api/proxy/image?url=${encodedUrl}`,
    fullUrl: isVideo ? rawUrl : `/api/proxy/image?url=${encodedUrl}`,
    previewUrl: isVideo ? rawUrl : null,
    downloadUrl: isVideo ? rawUrl : `/api/proxy/image?url=${encodedUrl}&download=1&name=${encodedName}`,
    source,
  };
}

/**
 * List ALL items inside ONE Google Drive folder using official API v3 with full nextPageToken pagination.
 * Supports thousands of photos inside a single folder cleanly.
 */
export async function listSingleDriveFolderViaApi(folderId, apiKey, folderPath = null) {
  const files = [];
  const subfolders = [];
  let folderName = folderPath ? folderPath.split('/').pop() : 'Google Drive Folder';

  // Grab folder title on root calls
  if (!folderPath) {
    try {
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=name&supportsAllDrives=true&key=${encodeURIComponent(apiKey)}`
      );
      if (metaRes.ok) {
        const meta = await metaRes.json();
        if (meta?.name) folderName = meta.name;
      }
    } catch {
      // ignore metadata failure
    }
  }

  let pageToken = '';
  let guard = 0;
  do {
    const q = `'${folderId}' in parents and trashed = false`;
    const params = new URLSearchParams({
      q,
      key: apiKey,
      pageSize: '200',
      orderBy: 'folder,name_natural',
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,imageMediaMetadata(width,height))',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`);
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(`Drive API returned HTTP ${res.status}: ${body.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    for (const item of data.files || []) {
      if (item.mimeType === 'application/vnd.google-apps.folder') {
        subfolders.push({ id: item.id, name: item.name });
      } else if (isLikelyImage(item.name, item.mimeType) || isLikelyVideo(item.name, item.mimeType)) {
        files.push(
          makeDriveMedia(item.id, item.name, folderPath, {
            mimeType: item.mimeType,
            size: item.size ? Number(item.size) : null,
            modifiedTime: item.modifiedTime || null,
            width: item.imageMediaMetadata?.width || null,
            height: item.imageMediaMetadata?.height || null,
          })
        );
      }
    }
    pageToken = data.nextPageToken || '';
    guard += 1;
  } while (pageToken && guard < 30);

  return {
    folderId,
    folderName,
    files,
    subfolders,
    mode: 'drive-api',
    mayBeTruncated: false,
  };
}

/**
 * Parse both Drive's embeddedfolderview AND (as a bonus merge) the main folder HTML page
 * so we capture every publicly exposed photo, video, and subfolder without requiring an API key.
 */
export async function listSingleDriveFolderPublic(folderId, folderPath = null) {
  const embeddedUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
  const res = await fetch(embeddedUrl, {
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
    redirect: 'follow',
  });

  if (res.status === 404) {
    const err = new Error('Folder not found. Double-check the link and make sure sharing is set to "Anyone with the link".');
    err.status = 404;
    throw err;
  }

  if (res.status === 401 || res.status === 403 || res.url.includes('accounts.google.com')) {
    const err = new Error('This Google Drive folder is private. Change sharing to "Anyone with the link (Viewer)" and try again.');
    err.status = 403;
    throw err;
  }

  if (!res.ok) {
    const err = new Error(`Google Drive returned HTTP ${res.status}.`);
    err.status = 502;
    throw err;
  }

  const html = await res.text();
  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  const folderName = titleMatch
    ? decodeHtmlEntities(titleMatch[1]).replace(/\s*-\s*Google Drive$/i, '').trim()
    : folderPath
      ? folderPath.split('/').pop()
      : 'Google Drive Folder';

  const fileMap = new Map();
  const subfolderMap = new Map();

  // 1. Primary parse: embeddedfolderview entries
  const entryRe = /id="entry-([a-zA-Z0-9_-]{10,120})"[\s\S]*?<a[^>]*href="([^"]+)"[\s\S]*?<div class="flip-entry-title">([^<]+)<\/div>/gi;
  let match;
  let rawEntryCount = 0;
  while ((match = entryRe.exec(html)) !== null) {
    rawEntryCount += 1;
    const [, id, href, rawTitle] = match;
    const name = decodeHtmlEntities(rawTitle).trim();
    if (href.includes('/folders/')) {
      if (!subfolderMap.has(id)) subfolderMap.set(id, { id, name });
    } else if (!NON_MEDIA_EXT_RE.test(name) && (isLikelyImage(name) || isLikelyVideo(name) || href.includes('/file/d/'))) {
      if (!fileMap.has(id)) fileMap.set(id, makeDriveMedia(id, name, folderPath));
    }
  }

  // 2. Fallback regex if Google alters embedded HTML classes
  if (fileMap.size === 0 && subfolderMap.size === 0) {
    const altRe = /"([a-zA-Z0-9_-]{20,60})"\s*,\s*\[[^\]]*\]\s*,\s*"([^"]+\.(?:jpe?g|png|webp|gif|heic|heif|avif|mp4|mov|m4v|webm|mkv|avi))"/gi;
    while ((match = altRe.exec(html)) !== null) {
      const [, id, rawName] = match;
      const name = cleanFileName(rawName);
      if (!fileMap.has(id)) fileMap.set(id, makeDriveMedia(id, name, folderPath));
    }
  }

  // 3. Supplemental scrape from main folder HTML (often exposes additional items beyond 50 or when embedded is capped)
  if (rawEntryCount >= 48 || fileMap.size === 0) {
    try {
      const mainRes = await fetch(`https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`, {
        headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
        redirect: 'follow',
      });
      if (mainRes.ok && !mainRes.url.includes('accounts.google.com')) {
        const mainHtml = await mainRes.text();

        // Extract folder JSON tuples
        const folderJsonRe = /\\?"([a-zA-Z0-9_-]{20,60})\\?"\s*,\s*\[\\?"[a-zA-Z0-9_-]{10,60}\\?"\]\s*,\s*\\?"([^"\\]{1,160})\\?"\s*,\s*\\?"application\/vnd\.google-apps\.folder\\?"/g;
        while ((match = folderJsonRe.exec(mainHtml)) !== null) {
          const [, id, rawName] = match;
          if (id === folderId || subfolderMap.has(id)) continue;
          const name = cleanFileName(rawName);
          if (name) subfolderMap.set(id, { id, name });
        }

        // Extract image and video JSON tuples
        const mediaJsonRe = /\\?"([a-zA-Z0-9_-]{20,60})\\?"\s*,\s*\[\\?"[a-zA-Z0-9_-]{10,60}\\?"\]\s*,\s*\\?"([^"\\]{1,200})\\?"\s*,\s*\\?"((?:image|video)\/[a-zA-Z0-9.+-]+)\\?"/g;
        while ((match = mediaJsonRe.exec(mainHtml)) !== null) {
          const [, id, rawName, mimeType] = match;
          if (fileMap.has(id)) continue;
          const name = cleanFileName(rawName);
          if (name && !NON_MEDIA_EXT_RE.test(name)) {
            fileMap.set(id, makeDriveMedia(id, name, folderPath, { mimeType }));
          }
        }
      }
    } catch {
      // Main HTML supplement is best-effort
    }
  }

  // Sort photos naturally by filename
  const files = Array.from(fileMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  );
  const subfolders = Array.from(subfolderMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  );

  // Google's anonymous embeddedfolderview typically caps a single folder at ~50 entries
  const mayBeTruncated = rawEntryCount >= 49 || fileMap.size >= 49;

  return {
    folderId,
    folderName,
    files,
    subfolders,
    mode: 'drive-public',
    mayBeTruncated,
  };
}

/**
 * Scan one Google Drive folder using API v3 if GOOGLE_DRIVE_API_KEY is configured, otherwise public scraping.
 */
export async function listSingleDriveFolder(folderId, folderPath = null) {
  const apiKey = getDriveApiKey();
  if (apiKey) {
    return listSingleDriveFolderViaApi(folderId, apiKey, folderPath);
  }
  return listSingleDriveFolderPublic(folderId, folderPath);
}

export async function scanGenericUrl(rawUrl) {
  const safeUrl = await assertSafePublicUrl(rawUrl);
  const parsed = new URL(safeUrl);

  if (parsed.hostname.endsWith('dropbox.com') && parsed.searchParams.has('dl')) {
    parsed.searchParams.set('raw', '1');
    parsed.searchParams.delete('dl');
  }

  if (IMAGE_EXT_RE.test(parsed.pathname) || VIDEO_EXT_RE.test(parsed.pathname)) {
    return {
      folderId: parsed.hostname,
      folderName: parsed.hostname,
      mode: 'direct-image',
      files: [makeProxiedMediaItem('web-001', safeUrl, deriveFilenameFromUrl(safeUrl, 1), 'web')],
      subfolders: [],
      note: 'Direct media link loaded. Paste a folder or gallery link to scan multiple photos and videos at once.',
    };
  }

  const res = await fetch(safeUrl, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,image/*,video/*;q=0.9,*/*;q=0.8',
    },
    redirect: 'follow',
  });

  if (res.status === 401 || res.status === 403) {
    const err = new Error('That link requires login or blocks automated access. Switch sharing to "Anyone with the link" or drop the downloaded photos in the Local Photos tab.');
    err.status = 403;
    throw err;
  }

  if (!res.ok) {
    const err = new Error(`Could not open that link (HTTP ${res.status}). Check that it is public and valid.`);
    err.status = 502;
    throw err;
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.startsWith('image/') || contentType.startsWith('video/')) {
    return {
      folderId: parsed.hostname,
      folderName: parsed.hostname,
      mode: 'direct-image',
      files: [makeProxiedMediaItem('web-001', safeUrl, deriveFilenameFromUrl(safeUrl, 1), 'web')],
      subfolders: [],
      note: null,
    };
  }

  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
    const err = new Error('That link did not return a photo gallery page or media file.');
    err.status = 400;
    throw err;
  }

  const html = await res.text();
  const baseUrl = res.url || safeUrl;
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const folderName = titleMatch
    ? decodeHtmlEntities(titleMatch[1]).trim().slice(0, 80)
    : parsed.hostname;

  const isDropbox = parsed.hostname.endsWith('dropbox.com');
  const found = new Map();
  const MAX_WEB_ITEMS = 1000;

  const addCandidate = (candidateRaw, altText = '') => {
    if (!candidateRaw || found.size >= MAX_WEB_ITEMS) return;
    const cleaned = decodeHtmlEntities(candidateRaw)
      .replace(/\\u0026/g, '&')
      .replace(/\\\//g, '/')
      .trim();
    if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('blob:')) return;

    let resolved;
    try {
      resolved = new URL(cleaned, baseUrl).toString();
    } catch {
      return;
    }

    const lower = resolved.toLowerCase();
    if (
      /(\.svg|favicon|sprite|logo[-_.]|icon[-_.]|pixel|tracking|badge|emoji|1x1|blank\.gif|gravatar|doubleclick|analytics)/i.test(
        lower
      )
    ) {
      return;
    }
    if (found.has(resolved)) return;

    const cleanAlt = altText ? altText.replace(/[^\w.\- ()]/g, '_').trim().slice(0, 60) : '';
    const name =
      cleanAlt && (IMAGE_EXT_RE.test(cleanAlt) || VIDEO_EXT_RE.test(cleanAlt))
        ? cleanAlt
        : deriveFilenameFromUrl(resolved, found.size + 1);
    found.set(resolved, { url: resolved, name });
  };

  if (isDropbox) {
    const dbRe = /https?:\\?\/\\?\/[^"'\\s<>]*(?:uc\.dropboxusercontent\.com|dl\.dropboxusercontent\.com|previews\.dropbox\.com)[^"'\\s<>]*/gi;
    let m;
    while ((m = dbRe.exec(html)) !== null) {
      addCandidate(m[0]);
      if (found.size >= MAX_WEB_ITEMS) break;
    }
  }

  const anchorRe = /<a[^>]+href=["']([^"']+\.(?:jpe?g|png|webp|avif|gif|mp4|mov|m4v|webm)(?:\?[^"']*)?)["'][^>]*>/gi;
  let m;
  while ((m = anchorRe.exec(html)) !== null) {
    addCandidate(m[1]);
    if (found.size >= MAX_WEB_ITEMS) break;
  }

  const videoTagRe = /<(?:video|source)\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  while ((m = videoTagRe.exec(html)) !== null) {
    addCandidate(m[1]);
    if (found.size >= MAX_WEB_ITEMS) break;
  }

  const imgTagRe = /<img\b[^>]*>/gi;
  while ((m = imgTagRe.exec(html)) !== null) {
    const tag = m[0];
    const altMatch = tag.match(/\balt=["']([^"']*)["']/i);
    const alt = altMatch ? altMatch[1] : '';
    const dataSrc = tag.match(/\bdata-(?:src|original|lazy-src|full)=["']([^"']+)["']/i);
    const srcset = tag.match(/\bsrcset=["']([^"']+)["']/i);
    const src = tag.match(/\bsrc=["']([^"']+)["']/i);

    if (dataSrc) {
      addCandidate(dataSrc[1], alt);
    } else if (srcset) {
      const parts = srcset[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const best = parts[parts.length - 1]?.split(/\s+/)[0];
      addCandidate(best, alt);
    } else if (src) {
      addCandidate(src[1], alt);
    }
    if (found.size >= MAX_WEB_ITEMS) break;
  }

  if (found.size === 0) {
    const ogRe = /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/gi;
    while ((m = ogRe.exec(html)) !== null) {
      addCandidate(m[1]);
    }
  }

  if (found.size === 0) {
    const hint = isDropbox
      ? 'Dropbox rendered this folder dynamically so direct public scraping could not list individual files. You can download the folder ZIP or drop photos/videos into Upload photos for instant matching.'
      : 'No publicly accessible photos or videos were found on that page. If the album requires sign-in or loads dynamically with JavaScript, download the files and drop them into Upload photos.';
    const err = new Error(hint);
    err.status = 404;
    throw err;
  }

  const files = Array.from(found.values()).map((entry, i) =>
    makeProxiedMediaItem(`web-${String(i + 1).padStart(3, '0')}`, entry.url, entry.name, isDropbox ? 'dropbox' : 'web')
  );

  return {
    folderId: parsed.hostname,
    folderName,
    mode: isDropbox ? 'dropbox' : 'web-gallery',
    files,
    subfolders: [],
    note: isDropbox
      ? 'Loaded public previews from Dropbox. For original full-resolution exports, drop downloaded files in Local Photos.'
      : null,
  };
}
