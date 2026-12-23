import { DRIVE_ID_RE, listSingleDriveFolder } from './_lib/scanner.mjs';

/**
 * Scan one Google Drive folder (used by the client's recursive BFS folder scanner so large
 * multi-folder event Drives never hit serverless timeouts or artificial 6-folder caps).
 */
export default async (req) => {
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const folderId = String(body?.folderId || '').trim();
    const folderPath = body?.folderPath ? String(body.folderPath).trim().slice(0, 240) : null;

    if (!DRIVE_ID_RE.test(folderId)) {
      return Response.json({ error: 'Invalid folder ID.' }, { status: 400 });
    }

    const result = await listSingleDriveFolder(folderId, folderPath);
    return Response.json(result);
  } catch (err) {
    return Response.json(
      { error: err.message || 'Could not scan subfolder.' },
      { status: err.status || 500 }
    );
  }
};

export const config = {
  path: '/api/scan-folder',
  method: 'POST',
};
