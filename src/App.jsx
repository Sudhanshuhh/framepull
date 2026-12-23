import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Download,
  Film,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  Loader2,
  Play,
  ScanFace,
  Search,
  Sparkles,
  Upload,
  Users,
  X,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';
import CameraModal from './components/CameraModal.jsx';
import LightboxModal from './components/LightboxModal.jsx';
import {
  MATCH_COSINE_THRESHOLD,
  clusterEventFaces,
  ensureFaceModels,
  extractReferenceFace,
  matchPhotoAgainstReference,
  scanPhotoFaces,
  scanVideoFaces,
} from './lib/faceEngine.js';
import { downloadPhotosAsZip, downloadSinglePhoto } from './lib/downloadZip.js';

const MODE_LABELS = {
  demo: 'Sample gallery',
  local: 'Local photos',
  'drive-public': 'Google Drive',
  'drive-api': 'Google Drive',
  'drive-single': 'Google Drive',
  dropbox: 'Dropbox',
  'web-gallery': 'Web gallery',
  'direct-image': 'Direct image',
};

const ROOT_FOLDER_LABEL = 'Main folder';
const MAX_SUBFOLDERS = 120;
const FOLDER_CONCURRENCY = 3;

export default function App() {
  // Entry state — ephemeral one-off scan (nothing saved)
  const [sourceTab, setSourceTab] = useState('link'); // 'link' | 'local'
  const [sourceUrl, setSourceUrl] = useState('');
  const [loadingSource, setLoadingSource] = useState(false);
  const [sourceError, setSourceError] = useState('');
  const [isDraggingLocal, setIsDraggingLocal] = useState(false);

  // Loaded gallery state
  const [eventInfo, setEventInfo] = useState(null);
  const [photos, setPhotos] = useState([]);
  const [folderProgress, setFolderProgress] = useState({ active: false, scanned: 0, discovered: 0 });
  const [truncatedFolders, setTruncatedFolders] = useState([]);
  const [scanState, setScanState] = useState({ active: false, done: 0, total: 0, label: '' });

  // Reference selfie state
  const [reference, setReference] = useState(null);
  const [extractingSelfie, setExtractingSelfie] = useState(false);
  const [selfieError, setSelfieError] = useState('');

  // View & filter state (face boxes off by default for a calm, clean gallery)
  const [activeTab, setActiveTab] = useState('all'); // 'matches' | 'all' | 'people'
  const [activeFolder, setActiveFolder] = useState('__ALL__');
  const [searchQuery, setSearchQuery] = useState('');
  const [showFaceBoxes, setShowFaceBoxes] = useState(false);

  // Selection, downloads & modals
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [zipProgress, setZipProgress] = useState(null);
  const [showCamera, setShowCamera] = useState(false);
  const [lightboxId, setLightboxId] = useState(null);
  const [toast, setToast] = useState('');

  const scanRunRef = useRef(0);
  const scanQueueRef = useRef([]);
  const scanWorkerActiveRef = useRef(false);
  const queuedPhotoIdsRef = useRef(new Set());
  const scannedCountRef = useRef(0);
  const totalQueuedRef = useRef(0);

  const selfieInputRef = useRef(null);
  const localInputRef = useRef(null);

  const showToast = useCallback((msg) => setToast(msg), []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 2800);
    return () => clearTimeout(t);
  }, [toast]);

  // Reset the incremental ArcFace face-scanning queue
  const resetScanQueue = useCallback(() => {
    scanRunRef.current += 1;
    scanQueueRef.current = [];
    scanWorkerActiveRef.current = false;
    queuedPhotoIdsRef.current = new Set();
    scannedCountRef.current = 0;
    totalQueuedRef.current = 0;
    setScanState({ active: false, done: 0, total: 0, label: '' });
    return scanRunRef.current;
  }, []);

  // Push newly discovered photos into the live ArcFace face scanner without restarting previous work
  const enqueuePhotosForScan = useCallback(
    async (items, runId) => {
      if (runId !== scanRunRef.current) return;
      const fresh = items.filter((item) => !queuedPhotoIdsRef.current.has(item.id));
      if (!fresh.length) return;

      for (const item of fresh) {
        queuedPhotoIdsRef.current.add(item.id);
        scanQueueRef.current.push(item);
      }
      totalQueuedRef.current += fresh.length;

      setScanState({
        active: true,
        done: scannedCountRef.current,
        total: totalQueuedRef.current,
        label: 'Scanning photos…',
      });

      if (scanWorkerActiveRef.current) return;
      scanWorkerActiveRef.current = true;

      try {
        await ensureFaceModels((label) => {
          if (scanRunRef.current === runId) {
            setScanState((prev) => ({ ...prev, label }));
          }
        });
      } catch (err) {
        if (scanRunRef.current === runId) {
          scanWorkerActiveRef.current = false;
          setScanState({ active: false, done: 0, total: totalQueuedRef.current, label: '' });
          showToast('Could not load face recognition models.');
          console.error(err);
        }
        return;
      }

      while (scanQueueRef.current.length > 0) {
        if (runId !== scanRunRef.current) return;
        const item = scanQueueRef.current.shift();
        try {
          if (item.mediaType === 'video' && item.source === 'local') {
            const result = await scanVideoFaces(item.fullUrl);
            if (runId !== scanRunRef.current) return;
            setPhotos((prev) =>
              prev.map((p) =>
                p.id === item.id
                  ? {
                      ...p,
                      faces: result.faces,
                      width: result.width,
                      height: result.height,
                      duration: result.duration,
                      thumbUrl: result.posterDataUrl || p.thumbUrl,
                      scanStatus: 'done',
                    }
                  : p
              )
            );
          } else if (item.thumbUrl) {
            const result = await scanPhotoFaces(item.thumbUrl);
            if (runId !== scanRunRef.current) return;
            setPhotos((prev) =>
              prev.map((p) =>
                p.id === item.id
                  ? { ...p, faces: result.faces, width: result.width, height: result.height, scanStatus: 'done' }
                  : p
              )
            );
          } else {
            setPhotos((prev) =>
              prev.map((p) => (p.id === item.id ? { ...p, faces: [], scanStatus: 'done' } : p))
            );
          }
        } catch {
          if (runId !== scanRunRef.current) return;
          setPhotos((prev) =>
            prev.map((p) => (p.id === item.id ? { ...p, faces: [], scanStatus: 'error' } : p))
          );
        } finally {
          scannedCountRef.current += 1;
          if (runId === scanRunRef.current) {
            const done = scannedCountRef.current;
            const total = totalQueuedRef.current;
            setScanState({
              active: done < total,
              done,
              total,
              label: done < total ? 'Scanning media…' : 'Ready',
            });
          }
        }
      }

      if (runId === scanRunRef.current) {
        scanWorkerActiveRef.current = false;
        setScanState({
          active: false,
          done: scannedCountRef.current,
          total: totalQueuedRef.current,
          label: 'Ready',
        });
      }
    },
    [showToast]
  );

  // Crawl ALL subfolders recursively in parallel batches of 3 (zero artificial 6-folder cap, zero timeouts)
  const crawlDriveSubfolders = useCallback(
    async (rootId, initialSubfolders, runId, initialTruncated = []) => {
      const seenFolders = new Set([rootId]);
      const seenFileIds = new Set();
      const queue = initialSubfolders
        .filter((f) => f?.id && !seenFolders.has(f.id))
        .map((f) => {
          seenFolders.add(f.id);
          return { id: f.id, path: f.name };
        });

      const truncated = [...initialTruncated];
      let scanned = 1; // root already scanned
      let discovered = 1 + queue.length;

      setPhotos((prev) => {
        for (const p of prev) seenFileIds.add(p.id);
        return prev;
      });

      if (queue.length === 0) {
        setFolderProgress({ active: false, scanned: 1, discovered: 1 });
        setTruncatedFolders(truncated);
        return;
      }

      setFolderProgress({ active: true, scanned, discovered });
      setTruncatedFolders(truncated);

      const processOne = async (target) => {
        try {
          const res = await fetch('/api/scan-folder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ folderId: target.id, folderPath: target.path }),
          });
          if (!res.ok) return;
          const data = await res.json();
          if (runId !== scanRunRef.current) return;

          if (data.mayBeTruncated) {
            truncated.push(target.path);
          }

          // Enqueue nested subfolders (unlimited depth up to MAX_SUBFOLDERS total)
          for (const sub of data.subfolders || []) {
            if (!sub?.id || seenFolders.has(sub.id) || seenFolders.size >= MAX_SUBFOLDERS) continue;
            seenFolders.add(sub.id);
            queue.push({ id: sub.id, path: `${target.path}/${sub.name}` });
            discovered += 1;
          }

          // Append deduplicated photos live & immediately send to ArcFace queue
          const fresh = [];
          for (const f of data.files || []) {
            if (seenFileIds.has(f.id)) continue;
            seenFileIds.add(f.id);
            fresh.push({
              ...f,
              subfolder: target.path,
              faces: null,
              scanStatus: 'pending',
            });
          }

          if (fresh.length > 0) {
            setPhotos((prev) => [...prev, ...fresh]);
            enqueuePhotosForScan(fresh, runId);
          }
        } catch {
          // Ignore individual inaccessible subfolder and keep scanning others
        } finally {
          scanned += 1;
          if (runId === scanRunRef.current) {
            setFolderProgress({ active: queue.length > 0, scanned, discovered });
            setTruncatedFolders([...truncated]);
          }
        }
      };

      while (queue.length > 0 && runId === scanRunRef.current) {
        const batch = queue.splice(0, FOLDER_CONCURRENCY);
        await Promise.all(batch.map(processOne));
      }

      if (runId === scanRunRef.current) {
        setFolderProgress({ active: false, scanned, discovered });
        setTruncatedFolders([...truncated]);
      }
    },
    [enqueuePhotosForScan]
  );

  // Open ANY public link (Drive folder with unlimited subfolders, Dropbox, gallery URL, direct image)
  const handleScanLink = async (urlOverride) => {
    const targetUrl = (urlOverride ?? sourceUrl).trim();
    if (!targetUrl) {
      setSourceError('Paste a Google Drive, Dropbox, or public photo link first.');
      return;
    }
    setLoadingSource(true);
    setSourceError('');
    try {
      const res = await fetch('/api/scan-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: targetUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load photos from that link.');

      const runId = resetScanQueue();
      const rootPhotos = (data.files || []).map((f) => ({
        ...f,
        faces: null,
        scanStatus: 'pending',
      }));

      setEventInfo({
        folderName: data.folderName || 'Shared Photos',
        folderId: data.folderId,
        mode: data.mode,
        note: data.note || null,
        sampleSelfies: [],
      });
      setPhotos(rootPhotos);
      setReference(null);
      setSelectedIds(new Set());
      setActiveTab('all');
      setActiveFolder('__ALL__');
      setSearchQuery('');
      const initialTruncated = data.mayBeTruncated ? [data.folderName || ROOT_FOLDER_LABEL] : [];
      setTruncatedFolders(initialTruncated);

      if (rootPhotos.length > 0) {
        enqueuePhotosForScan(rootPhotos, runId);
      }

      // Crawl all subfolders recursively in parallel batches (no 6-folder cap!)
      if (data.mode?.startsWith('drive') && data.subfolders?.length > 0) {
        crawlDriveSubfolders(data.folderId, data.subfolders, runId, initialTruncated);
      } else {
        setFolderProgress({ active: false, scanned: 1, discovered: 1 });
      }
    } catch (err) {
      setSourceError(err.message);
    } finally {
      setLoadingSource(false);
    }
  };

  // Load curated sample gallery (with 3 folders so folder-wise view works immediately)
  const handleLoadDemo = async () => {
    setLoadingSource(true);
    setSourceError('');
    try {
      const res = await fetch('/api/demo');
      const data = await res.json();
      const runId = resetScanQueue();
      const initialPhotos = data.files.map((f) => ({ ...f, faces: null, scanStatus: 'pending' }));
      setEventInfo({
        folderName: data.folderName,
        folderId: data.folderId,
        mode: 'demo',
        note: null,
        sampleSelfies: data.sampleSelfies || [],
      });
      setPhotos(initialPhotos);
      setReference(null);
      setSelectedIds(new Set());
      setActiveTab('all');
      setActiveFolder('__ALL__');
      setSearchQuery('');
      setTruncatedFolders([]);
      setFolderProgress({ active: false, scanned: 1, discovered: 1 });
      enqueuePhotosForScan(initialPhotos, runId);
    } catch {
      setSourceError('Could not load the sample gallery.');
    } finally {
      setLoadingSource(false);
    }
  };

  // Load local photos & videos dropped by user
  const handleLocalFiles = (fileList) => {
    const valid = Array.from(fileList || []).filter(
      (f) => f.type.startsWith('image/') || f.type.startsWith('video/')
    );
    if (valid.length === 0) {
      setSourceError('No photo or video files detected. Drop JPG, PNG, WebP, MP4, MOV, or WebM files.');
      return;
    }
    setSourceError('');
    const runId = resetScanQueue();
    const initialPhotos = valid.map((file, idx) => {
      const objectUrl = URL.createObjectURL(file);
      const isVideo = file.type.startsWith('video/');
      const rel = file.webkitRelativePath || '';
      const subfolder = rel.includes('/') ? rel.split('/').slice(1, -1).join('/') || null : null;
      return {
        id: `local-${Date.now()}-${idx}`,
        name: file.name,
        mediaType: isVideo ? 'video' : 'image',
        mimeType: file.type,
        size: file.size,
        subfolder,
        thumbUrl: isVideo ? null : objectUrl,
        fullUrl: objectUrl,
        previewUrl: isVideo ? objectUrl : null,
        downloadUrl: objectUrl,
        source: 'local',
        localFile: file,
        faces: null,
        scanStatus: 'pending',
      };
    });
    const vCount = initialPhotos.filter((x) => x.mediaType === 'video').length;
    setEventInfo({
      folderName: vCount > 0 ? `${initialPhotos.length - vCount} photos · ${vCount} videos` : `${initialPhotos.length} local photos`,
      folderId: 'local',
      mode: 'local',
      note: null,
      sampleSelfies: [],
    });
    setPhotos(initialPhotos);
    setReference(null);
    setSelectedIds(new Set());
    setActiveTab('all');
    setActiveFolder('__ALL__');
    setSearchQuery('');
    setTruncatedFolders([]);
    setFolderProgress({ active: false, scanned: 1, discovered: 1 });
    enqueuePhotosForScan(initialPhotos, runId);
  };

  const applySelfieSource = async (imgUrl, label = 'You', presetId = null) => {
    setExtractingSelfie(true);
    setSelfieError('');
    try {
      const extracted = await extractReferenceFace(imgUrl);
      if (!extracted) {
        setSelfieError('No clear face found. Try a front-facing, well-lit selfie.');
        return;
      }
      setReference({
        id: presetId,
        label,
        avatar: extracted.avatar,
        descriptor: extracted.descriptor,
        descriptors: extracted.descriptors,
      });
      setActiveTab('matches');
    } catch {
      setSelfieError('Could not read that image. Try a standard JPG or PNG selfie.');
    } finally {
      setExtractingSelfie(false);
    }
  };

  const handleSelfieFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => applySelfieSource(reader.result, 'You');
    reader.readAsDataURL(file);
  };

  const annotatedPhotos = useMemo(() => {
    return photos.map((p) => {
      if (!reference) return { ...p, match: null };
      const match = matchPhotoAgainstReference(p, reference, MATCH_COSINE_THRESHOLD);
      return { ...p, match };
    });
  }, [photos, reference]);

  const matchedCount = useMemo(
    () => annotatedPhotos.filter((p) => p.match?.matched).length,
    [annotatedPhotos]
  );

  const videoCount = useMemo(
    () => annotatedPhotos.filter((p) => p.mediaType === 'video').length,
    [annotatedPhotos]
  );

  const peopleClusters = useMemo(() => {
    const scanned = annotatedPhotos.filter((p) => p.faces && p.faces.length > 0);
    if (scanned.length === 0) return [];
    return clusterEventFaces(scanned);
  }, [annotatedPhotos]);

  // Distinct folder names across the loaded gallery (for folder-wise pills and section headers)
  const folderList = useMemo(() => {
    const hasSub = annotatedPhotos.some((p) => Boolean(p.subfolder));
    if (!hasSub) return [];

    const counts = new Map();
    for (const p of annotatedPhotos) {
      if (activeTab === 'matches' && reference && !p.match?.matched) continue;
      if (activeTab === 'videos' && p.mediaType !== 'video') continue;
      const key = p.subfolder || ROOT_FOLDER_LABEL;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
  }, [annotatedPhotos, activeTab, reference]);

  useEffect(() => {
    if (activeFolder !== '__ALL__' && !folderList.some((f) => f.name === activeFolder)) {
      setActiveFolder('__ALL__');
    }
  }, [activeFolder, folderList]);

  const hasMultipleFolders = useMemo(() => {
    const allFolders = new Set(photos.map((p) => p.subfolder || ROOT_FOLDER_LABEL));
    return photos.some((p) => Boolean(p.subfolder)) && allFolders.size >= 2;
  }, [photos]);

  const visiblePhotos = useMemo(() => {
    let list = annotatedPhotos;
    if (activeTab === 'matches' && reference) {
      list = list.filter((p) => p.match?.matched);
    } else if (activeTab === 'videos') {
      list = list.filter((p) => p.mediaType === 'video');
    }

    if (hasMultipleFolders && activeFolder !== '__ALL__') {
      list = list.filter((p) => (p.subfolder || ROOT_FOLDER_LABEL) === activeFolder);
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.subfolder && p.subfolder.toLowerCase().includes(q))
      );
    }

    const sorted = [...list];
    if (reference) {
      sorted.sort((a, b) => (b.match?.similarity ?? -1) - (a.match?.similarity ?? -1));
    } else {
      sorted.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    }
    return sorted;
  }, [annotatedPhotos, activeTab, reference, hasMultipleFolders, activeFolder, searchQuery]);

  // Group visible photos folder-wise when showing multiple folders
  const groupedSections = useMemo(() => {
    if (!hasMultipleFolders) {
      return [{ folder: null, items: visiblePhotos }];
    }
    const groups = new Map();
    for (const p of visiblePhotos) {
      const key = p.subfolder || ROOT_FOLDER_LABEL;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    }
    return Array.from(groups.entries()).map(([folder, items]) => ({ folder, items }));
  }, [hasMultipleFolders, visiblePhotos]);

  const toggleSelect = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleToggleFolderSelect = (items) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allIn = items.every((p) => next.has(p.id));
      for (const p of items) {
        if (allIn) next.delete(p.id);
        else next.add(p.id);
      }
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    if (visiblePhotos.length > 0 && visiblePhotos.every((p) => selectedIds.has(p.id))) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visiblePhotos.map((p) => p.id)));
    }
  };

  const handleDownloadOne = async (photo) => {
    try {
      await downloadSinglePhoto(photo);
      showToast(`Saved ${photo.name}`);
    } catch {
      showToast(`Could not download ${photo.name}`);
    }
  };

  const handleDownloadZip = async () => {
    const chosen = annotatedPhotos.filter((p) => selectedIds.has(p.id));
    if (chosen.length === 0) return;
    setZipProgress({ done: 0, total: chosen.length });
    try {
      const label = reference
        ? `framepull-${reference.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.zip`
        : 'framepull-photos.zip';
      const result = await downloadPhotosAsZip(chosen, label, (done, total) => setZipProgress({ done, total }));
      if (result?.skippedVideos > 0) {
        showToast(`ZIP ready (${result.skippedVideos} Drive video${result.skippedVideos === 1 ? '' : 's'} must be downloaded individually)`);
      } else {
        showToast(`Downloaded ${chosen.length} files`);
      }
    } catch {
      showToast('Failed to create ZIP archive.');
    } finally {
      setZipProgress(null);
    }
  };

  const handleClearScan = () => {
    resetScanQueue();
    for (const p of photos) {
      if (p.source === 'local' && p.thumbUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(p.thumbUrl);
      }
      if (p.source === 'local' && p.fullUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(p.fullUrl);
      }
    }
    setEventInfo(null);
    setPhotos([]);
    setReference(null);
    setSelectedIds(new Set());
    setFolderProgress({ active: false, scanned: 0, discovered: 0 });
    setTruncatedFolders([]);
    setActiveFolder('__ALL__');
    setSourceUrl('');
    setSourceError('');
    setSelfieError('');
    setLightboxId(null);
    setShowFaceBoxes(false);
  };

  const lightboxIndex = useMemo(
    () => (lightboxId ? visiblePhotos.findIndex((p) => p.id === lightboxId) : -1),
    [lightboxId, visiblePhotos]
  );
  const lightboxPhoto = lightboxIndex >= 0 ? visiblePhotos[lightboxIndex] : null;
  const allVisibleSelected = visiblePhotos.length > 0 && visiblePhotos.every((p) => selectedIds.has(p.id));

  const formatDuration = (sec) => {
    if (!Number.isFinite(sec) || sec <= 0) return 'Video';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const renderPhotoCard = (photo) => {
    const isSelected = selectedIds.has(photo.id);
    const isMatched = Boolean(photo.match?.matched);
    const isVideo = photo.mediaType === 'video';
    return (
      <article key={photo.id} className={`photo-card ${isSelected ? 'selected' : ''}`}>
        <div className="photo-media" onClick={() => setLightboxId(photo.id)}>
          {photo.thumbUrl ? (
            <img src={photo.thumbUrl} alt={photo.name} loading="lazy" />
          ) : (
            <div className="video-placeholder">
              <Film size={24} color="#f4a490" />
              <span>{photo.name}</span>
            </div>
          )}

          {showFaceBoxes &&
            !isVideo &&
            photo.faces?.map((face) => (
              <div
                key={face.faceIndex}
                className={`face-box ${
                  isMatched && photo.match.matchedFaceIndex === face.faceIndex ? 'is-match' : ''
                }`}
                style={{
                  left: `${face.box.x * 100}%`,
                  top: `${face.box.y * 100}%`,
                  width: `${face.box.w * 100}%`,
                  height: `${face.box.h * 100}%`,
                }}
              />
            ))}

          {isVideo && (
            <span className="video-badge">
              <Play size={11} fill="currentColor" strokeWidth={0} />
              {formatDuration(photo.duration)}
            </span>
          )}

          <button
            type="button"
            className={`select-toggle ${isSelected ? 'checked' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              toggleSelect(photo.id);
            }}
            aria-label={isSelected ? `Deselect ${photo.name}` : `Select ${photo.name}`}
          >
            {isSelected && <Check size={14} strokeWidth={2.8} />}
          </button>

          <button
            type="button"
            className="quick-download"
            onClick={(e) => {
              e.stopPropagation();
              handleDownloadOne(photo);
            }}
            title={isVideo ? 'Download video' : 'Download photo'}
            aria-label={`Download ${photo.name}`}
          >
            <Download size={14} />
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="app-root">
      {/* Minimal Header */}
      <header className="topbar">
        <div className="topbar-inner">
          <button type="button" className="brand" onClick={handleClearScan} id="brand-home-btn">
            <span className="brand-mark">
              <ScanFace size={17} />
            </span>
            <span className="brand-name">FramePull</span>
          </button>

          <div className="topbar-meta">
            {eventInfo ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleClearScan} id="clear-scan-btn">
                <RotateCcw size={13} />
                New link
              </button>
            ) : (
              <span className="privacy-label">Private one-off scan</span>
            )}
          </div>
        </div>
      </header>

      <main className="page-shell">
        {!eventInfo ? (
          /* ================= CLEAN LANDING VIEW ================= */
          <section className="landing">
            <div className="landing-copy">
              <h1 className="hero-title">
                Find <em>your</em> photos in any shared link.
              </h1>
              <p className="hero-subtitle">
                Paste a Google Drive, Dropbox, or gallery link and add a selfie. We pull out every
                photo you’re in—locally, with nothing saved.
              </p>

              <div className="source-card">
                <div className="mode-tabs" role="tablist" aria-label="Photo source">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sourceTab === 'link'}
                    className={`mode-tab ${sourceTab === 'link' ? 'active' : ''}`}
                    onClick={() => {
                      setSourceTab('link');
                      setSourceError('');
                    }}
                    id="tab-source-link"
                  >
                    <Link2 size={14} />
                    Paste link
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sourceTab === 'local'}
                    className={`mode-tab ${sourceTab === 'local' ? 'active' : ''}`}
                    onClick={() => {
                      setSourceTab('local');
                      setSourceError('');
                    }}
                    id="tab-source-local"
                  >
                    <FolderOpen size={14} />
                    Upload photos
                  </button>
                </div>

                {sourceTab === 'link' ? (
                  <form
                    className="drive-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleScanLink();
                    }}
                  >
                    <div className="drive-input-wrap">
                      <Link2 size={16} className="drive-input-icon" />
                      <input
                        id="source-url-input"
                        type="text"
                        className="drive-input"
                        placeholder="https://drive.google.com/drive/folders/..."
                        value={sourceUrl}
                        onChange={(e) => setSourceUrl(e.target.value)}
                        autoComplete="off"
                      />
                    </div>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      id="scan-link-btn"
                      disabled={loadingSource}
                    >
                      {loadingSource ? <Loader2 size={16} className="spin" /> : 'Scan link'}
                    </button>
                  </form>
                ) : (
                  <div
                    className={`local-dropzone ${isDraggingLocal ? 'dragging' : ''}`}
                    onClick={() => localInputRef.current?.click()}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDraggingLocal(true);
                    }}
                    onDragLeave={() => setIsDraggingLocal(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDraggingLocal(false);
                      handleLocalFiles(e.dataTransfer.files);
                    }}
                  >
                    <Upload size={20} color="var(--accent)" style={{ margin: '0 auto' }} />
                    <p>Drop photos or videos here, or browse</p>
                    <span>JPG, PNG, WebP, MP4, MOV, or WebM · stays on your device</span>
                    <input
                      ref={localInputRef}
                      type="file"
                      accept="image/*,video/*"
                      multiple
                      hidden
                      onChange={(e) => handleLocalFiles(e.target.files)}
                    />
                  </div>
                )}

                {sourceError && (
                  <div className="error-banner" role="alert">
                    <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                    <span>{sourceError}</span>
                  </div>
                )}

                <div className="helper-row">
                  <span>Drive, Dropbox, public albums, photos &amp; videos</span>
                  <button
                    type="button"
                    className="link-btn"
                    id="try-demo-btn"
                    onClick={handleLoadDemo}
                    disabled={loadingSource}
                  >
                    <Sparkles size={13} />
                    Try sample event
                  </button>
                </div>
              </div>
            </div>

            <div className="hero-visual" aria-hidden="true">
              <div className="collage-grid">
                <figure className="collage-photo collage-main">
                  <img src="/demo/DSC_0419_courtyard_portrait.jpg" alt="" />
                </figure>
                <div className="collage-stack">
                  <figure className="collage-photo collage-sub">
                    <img src="/demo/DSC_0412_rooftop_toast.jpg" alt="" />
                  </figure>
                  <figure className="collage-photo collage-sub">
                    <img src="/demo/DSC_0488_sparklers_sendoff.jpg" alt="" />
                  </figure>
                </div>
              </div>
            </div>
          </section>
        ) : (
          /* ================= CLEAN WORKSPACE VIEW ================= */
          <section className="workspace">
            <div className="workspace-header">
              <div>
                <span className="workspace-kicker">
                  {MODE_LABELS[eventInfo.mode] || 'One-off scan'} · {photos.length - videoCount} photos
                  {videoCount > 0 ? ` · ${videoCount} ${videoCount === 1 ? 'video' : 'videos'}` : ''}
                  {hasMultipleFolders ? ` · ${new Set(photos.map((p) => p.subfolder || ROOT_FOLDER_LABEL)).size} folders` : ''}
                </span>
                <h1 className="workspace-title">{eventInfo.folderName}</h1>
              </div>

              {activeTab !== 'people' && visiblePhotos.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  id="select-all-visible-btn"
                  onClick={handleSelectAllVisible}
                >
                  <Check size={14} />
                  {allVisibleSelected ? 'Deselect all' : `Select all (${visiblePhotos.length})`}
                </button>
              )}
            </div>

            {eventInfo.note && <div className="note-strip">{eventInfo.note}</div>}

            {truncatedFolders.length > 0 && (
              <div className="note-strip">
                Google Drive’s anonymous preview caps a single folder at ~50 items ({truncatedFolders.length}{' '}
                {truncatedFolders.length === 1 ? 'folder' : 'folders'} reached that limit). To load 100% of every
                subfolder, set <code>GOOGLE_DRIVE_API_KEY</code> in Netlify environment variables and redeploy.
              </div>
            )}

            {/* Clean Selfie Strip */}
            <div className="selfie-bar">
              <div className="selfie-left">
                <button
                  type="button"
                  className={`selfie-avatar-btn ${reference ? 'has-photo' : ''}`}
                  onClick={() => selfieInputRef.current?.click()}
                  title="Upload selfie"
                  id="upload-selfie-avatar-btn"
                >
                  {extractingSelfie ? (
                    <Loader2 size={20} className="spin" />
                  ) : reference?.avatar ? (
                    <img src={reference.avatar} alt={reference.label} />
                  ) : (
                    <Upload size={20} />
                  )}
                </button>

                <div className="selfie-copy">
                  <h2>{reference ? `${reference.label}` : 'Add your selfie'}</h2>
                  <p>
                    {reference
                      ? scanState.active || folderProgress.active
                        ? `Found ${matchedCount} so far…`
                        : `${matchedCount} matching ${matchedCount === 1 ? 'photo' : 'photos'}`
                      : 'We’ll automatically pull every photo you’re in.'}
                  </p>
                </div>

                <div className="selfie-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    id="upload-selfie-btn"
                    onClick={() => selfieInputRef.current?.click()}
                    disabled={extractingSelfie}
                  >
                    <Upload size={14} />
                    {reference ? 'Change' : 'Upload selfie'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    id="open-camera-btn"
                    onClick={() => setShowCamera(true)}
                    disabled={extractingSelfie}
                  >
                    <Camera size={14} />
                    Camera
                  </button>
                  {reference && (
                    <button
                      type="button"
                      className="btn-icon-subtle"
                      onClick={() => {
                        setReference(null);
                        setActiveTab('all');
                      }}
                      aria-label="Clear selfie"
                      title="Clear selfie"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>

                <input
                  ref={selfieInputRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={handleSelfieFile}
                />
              </div>

              {(eventInfo.sampleSelfies?.length > 0 || peopleClusters.length > 0) && (
                <div className="quick-people">
                  <span className="quick-label">
                    {eventInfo.sampleSelfies?.length > 0 ? 'Try guest' : 'Faces'}
                  </span>
                  {eventInfo.sampleSelfies?.length > 0
                    ? eventInfo.sampleSelfies.map((guest) => (
                        <button
                          key={guest.id}
                          type="button"
                          id={`sample-selfie-${guest.id}`}
                          className={`guest-chip ${reference?.id === guest.id ? 'active' : ''}`}
                          onClick={() => applySelfieSource(guest.avatar, guest.name, guest.id)}
                          disabled={extractingSelfie}
                        >
                          <img src={guest.avatar} alt={guest.name} />
                          <span>{guest.name}</span>
                        </button>
                      ))
                    : peopleClusters.slice(0, 5).map((person, idx) => (
                        <button
                          key={person.id}
                          type="button"
                          className={`guest-chip ${reference?.id === person.id ? 'active' : ''}`}
                          onClick={() => {
                            setReference({
                              id: person.id,
                              label: `Person ${idx + 1}`,
                              avatar: person.avatar,
                              descriptor: person.descriptor,
                              descriptors: person.descriptors,
                            });
                            setActiveTab('matches');
                          }}
                          title={`Person ${idx + 1} (${person.count} photos)`}
                        >
                          <img src={person.avatar} alt={`Person ${idx + 1}`} />
                          <span>{person.count}</span>
                        </button>
                      ))}
                </div>
              )}
            </div>

            {selfieError && (
              <div className="error-banner" style={{ marginBottom: 16 }} role="alert">
                <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{selfieError}</span>
              </div>
            )}

            {/* Slim Progress Strip (Subfolder loading + Face scanning) */}
            {(folderProgress.active || scanState.active) && (
              <div className="scan-strip" role="status">
                <div className="scan-strip-top">
                  <span>
                    <Loader2 size={14} className="spin" />
                    {folderProgress.active
                      ? `Loading folders (${folderProgress.scanned}/${folderProgress.discovered}) · ${scanState.label || 'Scanning…'}`
                      : scanState.label}
                  </span>
                  <code>
                    {scanState.done}/{scanState.total}
                  </code>
                </div>
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{
                      width: `${scanState.total ? Math.round((scanState.done / scanState.total) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Clean Navigation Bar */}
            <div className="toolbar">
              <div className="view-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'matches'}
                  id="tab-view-matches"
                  className={`view-tab ${activeTab === 'matches' ? 'active' : ''}`}
                  onClick={() => setActiveTab('matches')}
                  disabled={!reference}
                >
                  Matches
                  <span className="tab-count">{reference ? matchedCount : '—'}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'all'}
                  id="tab-view-all"
                  className={`view-tab ${activeTab === 'all' ? 'active' : ''}`}
                  onClick={() => setActiveTab('all')}
                >
                  All
                  <span className="tab-count">{photos.length}</span>
                </button>
                {videoCount > 0 && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'videos'}
                    id="tab-view-videos"
                    className={`view-tab ${activeTab === 'videos' ? 'active' : ''}`}
                    onClick={() => setActiveTab('videos')}
                  >
                    Videos
                    <span className="tab-count">{videoCount}</span>
                  </button>
                )}
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'people'}
                  id="tab-view-people"
                  className={`view-tab ${activeTab === 'people' ? 'active' : ''}`}
                  onClick={() => setActiveTab('people')}
                >
                  People
                  <span className="tab-count">{peopleClusters.length}</span>
                </button>
              </div>

              {activeTab !== 'people' && (
                <div className="toolbar-right">
                  <div className="search-box">
                    <Search size={14} />
                    <input
                      type="text"
                      className="search-input"
                      placeholder="Search filename or folder"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      aria-label="Search filename or folder"
                    />
                  </div>
                </div>
              )}
            </div>

            {activeTab === 'videos' && eventInfo.mode?.startsWith('drive') && (
              <div className="note-strip">
                Play any video directly by clicking it. Face matching checks each Google Drive video’s cover thumbnail; local uploaded clips are scanned across multiple frames.
              </div>
            )}

            {/* Folder-wise Filter Pills (only shown when link contains multiple folders) */}
            {activeTab !== 'people' && hasMultipleFolders && folderList.length > 1 && (
              <div className="folder-pills" role="tablist" aria-label="Filter by folder">
                <button
                  type="button"
                  className={`folder-pill ${activeFolder === '__ALL__' ? 'active' : ''}`}
                  onClick={() => setActiveFolder('__ALL__')}
                  id="folder-pill-all"
                >
                  All folders
                  <span>
                    {activeTab === 'matches' && reference
                      ? matchedCount
                      : activeTab === 'videos'
                        ? videoCount
                        : photos.length}
                  </span>
                </button>
                {folderList.map((f) => (
                  <button
                    key={f.name}
                    type="button"
                    className={`folder-pill ${activeFolder === f.name ? 'active' : ''}`}
                    onClick={() => setActiveFolder(f.name)}
                  >
                    <Folder size={13} />
                    {f.name}
                    <span>{f.count}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Content Body */}
            {activeTab === 'people' ? (
              peopleClusters.length > 0 ? (
                <div className="people-grid">
                  {peopleClusters.map((person, idx) => (
                    <button
                      key={person.id}
                      type="button"
                      className="person-card"
                      onClick={() => {
                        setReference({
                          id: person.id,
                          label: `Person ${idx + 1}`,
                          avatar: person.avatar,
                          descriptor: person.descriptor,
                          descriptors: person.descriptors,
                        });
                        setActiveTab('matches');
                      }}
                    >
                      <img src={person.avatar} alt={`Person ${idx + 1}`} className="person-avatar" />
                      <div className="person-label">Person {idx + 1}</div>
                      <div className="person-count">
                        {person.count} {person.count === 1 ? 'photo' : 'photos'}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  <Users size={26} color="var(--ink-3)" style={{ margin: '0 auto' }} />
                  <h3>{scanState.active || folderProgress.active ? 'Grouping faces…' : 'No faces detected'}</h3>
                  <p>
                    {scanState.active || folderProgress.active
                      ? 'Faces appear automatically as photos finish scanning.'
                      : 'None of these photos contain clearly visible faces.'}
                  </p>
                </div>
              )
            ) : visiblePhotos.length === 0 ? (
              <div className="empty-state">
                <ImageIcon size={26} color="var(--ink-3)" style={{ margin: '0 auto' }} />
                <h3>No matching photos yet</h3>
                <p>
                  {scanState.active || folderProgress.active
                    ? 'Still loading folders and scanning — matches will appear automatically.'
                    : 'Try a clearer, front-facing selfie or check the People tab to pick your face directly.'}
                </p>
                {activeTab === 'matches' && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setActiveTab('people')}>
                    Browse People
                  </button>
                )}
              </div>
            ) : (
              <div className="folder-sections">
                {groupedSections.map((section) => {
                  const sectionAllSelected =
                    section.items.length > 0 && section.items.every((p) => selectedIds.has(p.id));
                  return (
                    <section key={section.folder || '__flat__'} className="folder-section">
                      {section.folder && (
                        <div className="folder-section-head">
                          <div className="folder-section-title">
                            <Folder size={16} color="var(--accent)" />
                            <h3>{section.folder}</h3>
                            <span>{section.items.length}</span>
                          </div>
                          <button
                            type="button"
                            className="folder-select-btn"
                            onClick={() => handleToggleFolderSelect(section.items)}
                          >
                            {sectionAllSelected ? 'Deselect folder' : 'Select folder'}
                          </button>
                        </div>
                      )}
                      <div className="photo-grid">{section.items.map(renderPhotoCard)}</div>
                    </section>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Floating Download Dock */}
      {selectedIds.size > 0 && (
        <div className="selection-dock" role="region" aria-label="Selected photos">
          <span className="dock-count">
            <strong>{selectedIds.size}</strong> selected
          </span>
          <button type="button" className="dock-btn" onClick={() => setSelectedIds(new Set())}>
            Clear
          </button>
          <button
            type="button"
            className="dock-btn dock-btn-primary"
            id="download-zip-btn"
            onClick={handleDownloadZip}
            disabled={Boolean(zipProgress)}
          >
            {zipProgress ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
            {zipProgress ? `${zipProgress.done}/${zipProgress.total}` : 'Download ZIP'}
          </button>
        </div>
      )}

      {/* Modals */}
      {showCamera && (
        <CameraModal
          onClose={() => setShowCamera(false)}
          onCapture={(dataUrl) => {
            setShowCamera(false);
            applySelfieSource(dataUrl, 'You');
          }}
        />
      )}

      {lightboxPhoto && (
        <LightboxModal
          photo={lightboxPhoto}
          allMedia={annotatedPhotos}
          peopleClusters={peopleClusters}
          activeReference={reference}
          index={lightboxIndex}
          total={visiblePhotos.length}
          selected={selectedIds.has(lightboxPhoto.id)}
          showFaceBoxes={showFaceBoxes}
          onToggleFaceBoxes={() => setShowFaceBoxes((v) => !v)}
          onToggleSelect={toggleSelect}
          onSelectFace={(face) => {
            setReference({
              id: face.clusterId || face.key,
              label: face.label,
              avatar: face.crop,
              descriptor: face.descriptor,
              descriptors: face.descriptors,
            });
            setActiveTab('matches');
            setActiveFolder('__ALL__');
            setSearchQuery('');
            setLightboxId(null);
            showToast(`Showing all photos & videos of ${face.label}`);
          }}
          onPrev={() => {
            const nextIdx = (lightboxIndex - 1 + visiblePhotos.length) % visiblePhotos.length;
            setLightboxId(visiblePhotos[nextIdx].id);
          }}
          onNext={() => {
            const nextIdx = (lightboxIndex + 1) % visiblePhotos.length;
            setLightboxId(visiblePhotos[nextIdx].id);
          }}
          onDownload={handleDownloadOne}
          onClose={() => setLightboxId(null)}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          <Check size={14} color="#86efac" />
          {toast}
        </div>
      )}
    </div>
  );
}
