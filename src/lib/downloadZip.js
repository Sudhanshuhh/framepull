import JSZip from 'jszip';

/**
 * Trigger a browser download for a single blob or URL.
 */
export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Download one photo (works for Drive proxied URLs, Demo assets, and Local object URLs).
 */
export async function downloadSinglePhoto(photo) {
  if (photo.source === 'local' && photo.localFile) {
    saveBlob(photo.localFile, photo.name);
    return;
  }
  const target = photo.downloadUrl || photo.fullUrl || photo.thumbUrl;
  if (photo.mediaType === 'video') {
    const a = document.createElement('a');
    a.href = target;
    a.download = photo.name;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }
  const res = await fetch(target);
  if (!res.ok) throw new Error(`Failed to download ${photo.name}`);
  const blob = await res.blob();
  saveBlob(blob, photo.name);
}

/**
 * Bundle multiple selected photos into a single ZIP archive in-browser.
 */
export async function downloadPhotosAsZip(photos, zipName = 'framepull-my-photos.zip', onProgress) {
  const zip = new JSZip();
  const usedNames = new Map();
  let completed = 0;

  const uniqueName = (name) => {
    const clean = (name || 'photo.jpg').replace(/[/\\?%*:|"<>]/g, '_');
    const count = usedNames.get(clean) || 0;
    usedNames.set(clean, count + 1);
    if (count === 0) return clean;
    const dot = clean.lastIndexOf('.');
    if (dot === -1) return `${clean}_${count}`;
    return `${clean.slice(0, dot)}_${count}${clean.slice(dot)}`;
  };

  const uniqueFolders = new Set(photos.map((p) => p.subfolder).filter(Boolean));
  const useFolderPaths = uniqueFolders.size > 0;
  let skippedVideos = 0;

  for (const photo of photos) {
    try {
      let data;
      if (photo.source === 'local' && photo.localFile) {
        data = photo.localFile;
      } else if (photo.mediaType === 'video') {
        skippedVideos += 1;
        continue;
      } else {
        const res = await fetch(photo.downloadUrl || photo.fullUrl || photo.thumbUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.blob();
      }
      const folderPrefix = useFolderPaths && photo.subfolder
        ? `${photo.subfolder.split('/').map((s) => s.replace(/[/\\?%*:|"<>]/g, '_')).join('/')}/`
        : '';
      zip.file(uniqueName(`${folderPrefix}${photo.name}`), data);
    } catch (err) {
      console.warn('Skipped file in ZIP:', photo.name, err);
    } finally {
      completed += 1;
      onProgress?.(completed, photos.length);
    }
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  saveBlob(blob, zipName);
  return { completed, skippedVideos };
}

export function formatBytes(bytes) {
  if (!bytes || Number.isNaN(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
