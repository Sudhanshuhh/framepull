import {
  extractDriveInfo,
  listSingleDriveFolder,
  normalizeInputUrl,
  scanGenericUrl,
} from './_lib/scanner.mjs';

export default async (req) => {
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const rawUrl = normalizeInputUrl(body?.url || '');
    if (!rawUrl) {
      return Response.json(
        { error: 'Paste a Google Drive, Dropbox, or public photo link first.' },
        { status: 400 }
      );
    }

    const driveInfo = extractDriveInfo(rawUrl);

    if (driveInfo?.kind === 'file') {
      const id = driveInfo.id;
      return Response.json({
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
      // Return root folder files + ALL discovered direct subfolders; the client crawls subfolders
      // recursively via /api/scan-folder so there is zero 6-folder cap and zero serverless timeout.
      const rootResult = await listSingleDriveFolder(driveInfo.id, null);
      if (rootResult.files.length === 0 && rootResult.subfolders.length === 0) {
        return Response.json(
          {
            error:
              'No accessible photos or subfolders found in this Google Drive link. Make sure sharing is set to "Anyone with the link (Viewer)".',
            folderId: driveInfo.id,
          },
          { status: 404 }
        );
      }
      return Response.json(rootResult);
    }

    const webResult = await scanGenericUrl(rawUrl);
    return Response.json(webResult);
  } catch (err) {
    return Response.json(
      { error: err.message || 'Failed to scan that link.' },
      { status: err.status || 500 }
    );
  }
};

export const config = {
  path: ['/api/scan-link', '/api/drive/folder'],
  method: 'POST',
};
