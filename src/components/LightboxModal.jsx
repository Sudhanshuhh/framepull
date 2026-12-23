import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Check, X, ScanFace, Film } from 'lucide-react';
import { formatBytes } from '../lib/downloadZip';
import {
  MATCH_COSINE_THRESHOLD,
  cosineSimilarity,
  matchPhotoAgainstReference,
} from '../lib/faceEngine';

export default function LightboxModal({
  photo,
  allMedia = [],
  peopleClusters = [],
  activeReference = null,
  index,
  total,
  selected,
  showFaceBoxes,
  onToggleFaceBoxes,
  onToggleSelect,
  onSelectFace,
  onPrev,
  onNext,
  onDownload,
  onClose,
}) {
  const [hoveredFaceKey, setHoveredFaceKey] = useState(null);
  const isVideo = photo.mediaType === 'video';
  const isDriveVideo = isVideo && photo.source === 'drive' && Boolean(photo.previewUrl);

  // Deduplicate repeated detections of the same person across multi-frame local videos,
  // enrich each face with its People cluster descriptors (if clustered) and total appearance count.
  const uniqueFaces = useMemo(() => {
    const raw = photo.faces || [];
    if (!raw.length) return [];

    const groups = [];
    for (const face of raw) {
      let matchedGroup = null;
      for (const g of groups) {
        if (cosineSimilarity(face.descriptor, g.primary.descriptor) >= 0.48) {
          matchedGroup = g;
          break;
        }
      }
      if (matchedGroup) {
        matchedGroup.descriptors.push(face.descriptor);
        const curArea = (face.box?.w || 0) * (face.box?.h || 0) * (face.confidence || 0.5);
        const bestArea =
          (matchedGroup.primary.box?.w || 0) *
          (matchedGroup.primary.box?.h || 0) *
          (matchedGroup.primary.confidence || 0.5);
        if (curArea > bestArea) {
          matchedGroup.primary = face;
        }
        matchedGroup.faceIndices.add(face.faceIndex);
      } else {
        groups.push({
          key: `f-${face.faceIndex}`,
          primary: face,
          descriptors: [face.descriptor],
          faceIndices: new Set([face.faceIndex]),
        });
      }
    }

    return groups.map((g, i) => {
      // Check if this face belongs to a known cluster across the gallery for richer multi-angle matching
      let clusterIdx = -1;
      let bestClusterSim = -1;
      for (let cIdx = 0; cIdx < peopleClusters.length; cIdx++) {
        const c = peopleClusters[cIdx];
        const sim = cosineSimilarity(g.primary.descriptor, c.descriptor);
        if (sim >= MATCH_COSINE_THRESHOLD && sim > bestClusterSim) {
          bestClusterSim = sim;
          clusterIdx = cIdx;
        }
      }
      const matchedCluster = clusterIdx >= 0 ? peopleClusters[clusterIdx] : null;
      const descriptors = matchedCluster
        ? matchedCluster.descriptors
        : g.descriptors;

      // Count how many photos + videos in the loaded gallery contain this person
      const refCandidate = { descriptor: g.primary.descriptor, descriptors };
      let matchCount = 0;
      for (const item of allMedia) {
        if (matchPhotoAgainstReference(item, refCandidate, MATCH_COSINE_THRESHOLD).matched) {
          matchCount += 1;
        }
      }

      const isActivePerson = activeReference
        ? cosineSimilarity(g.primary.descriptor, activeReference.descriptor) >= MATCH_COSINE_THRESHOLD
        : false;

      return {
        key: g.key,
        faceIndex: g.primary.faceIndex,
        faceIndices: g.faceIndices,
        box: g.primary.box,
        crop: g.primary.crop,
        descriptor: matchedCluster?.descriptor || g.primary.descriptor,
        descriptors,
        clusterId: matchedCluster?.id || null,
        label: matchedCluster ? `Person ${clusterIdx + 1}` : `Face ${i + 1}`,
        matchCount: Math.max(1, matchCount),
        isActivePerson,
      };
    });
  }, [photo.faces, peopleClusters, allMedia, activeReference]);

  useEffect(() => {
    setHoveredFaceKey(null);
  }, [photo.id]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') onPrev();
      else if (e.key === 'ArrowRight') onNext();
      else if (e.key === ' ' && !isVideo) {
        e.preventDefault();
        onToggleSelect(photo.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onPrev, onNext, onToggleSelect, photo.id, isVideo]);

  const hoveredFace = useMemo(
    () => (hoveredFaceKey ? uniqueFaces.find((f) => f.key === hoveredFaceKey) : null),
    [hoveredFaceKey, uniqueFaces]
  );

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={photo.name}>
      <div className="lightbox-shell" onClick={(e) => e.stopPropagation()}>
        <div className="lightbox-top">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            {isVideo && <Film size={15} color="#f4a490" style={{ flexShrink: 0 }} />}
            <span className="lightbox-title">{photo.name}</span>
            <span style={{ fontSize: 12, color: '#a8a29e', fontFamily: 'var(--font-mono)' }}>
              {index + 1} / {total}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {!isVideo && (
              <button
                type="button"
                className="dock-btn"
                onClick={onToggleFaceBoxes}
                style={{
                  background: showFaceBoxes ? 'rgba(200, 75, 49, 0.35)' : 'rgba(255,255,255,0.1)',
                }}
              >
                <ScanFace size={15} />
                {showFaceBoxes ? 'Hide boxes' : 'Show boxes'}
              </button>
            )}
            <button type="button" className="dock-btn" onClick={onClose} aria-label="Close lightbox">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="lightbox-stage">
          {total > 1 && (
            <button
              type="button"
              className="lightbox-nav lightbox-prev"
              onClick={onPrev}
              aria-label="Previous item"
            >
              <ChevronLeft size={20} />
            </button>
          )}

          {isVideo ? (
            isDriveVideo ? (
              <iframe
                src={photo.previewUrl}
                title={photo.name}
                className="lightbox-video-frame"
                allow="autoplay; fullscreen"
                allowFullScreen
              />
            ) : (
              <video
                src={photo.previewUrl || photo.fullUrl}
                controls
                autoPlay
                playsInline
                className="lightbox-video-el"
              />
            )
          ) : (
            <div className="lightbox-img-wrap">
              <img src={photo.fullUrl || photo.thumbUrl} alt={photo.name} />
              {(showFaceBoxes || hoveredFace) &&
                photo.faces?.map((face) => {
                  const isHovered = hoveredFace?.faceIndices.has(face.faceIndex);
                  if (!showFaceBoxes && !isHovered) return null;
                  return (
                    <div
                      key={face.faceIndex}
                      className={`face-box ${
                        isHovered || (photo.match?.matched && photo.match.matchedFaceIndex === face.faceIndex)
                          ? 'is-match'
                          : ''
                      }`}
                      style={{
                        left: `${face.box.x * 100}%`,
                        top: `${face.box.y * 100}%`,
                        width: `${face.box.w * 100}%`,
                        height: `${face.box.h * 100}%`,
                      }}
                    />
                  );
                })}
            </div>
          )}

          {total > 1 && (
            <button
              type="button"
              className="lightbox-nav lightbox-next"
              onClick={onNext}
              aria-label="Next item"
            >
              <ChevronRight size={20} />
            </button>
          )}
        </div>

        {/* Popup strip of every face present in this photo or video */}
        {uniqueFaces.length > 0 && (
          <div className="lightbox-faces-bar" role="region" aria-label={`People in this ${isVideo ? 'video' : 'photo'}`}>
            <div className="lightbox-faces-meta">
              <span className="lightbox-faces-title">
                {isVideo ? 'Faces in this video' : 'Faces in this photo'}
              </span>
              <span className="lightbox-faces-hint">Click a face to see all their photos &amp; videos</span>
            </div>

            <div className="lightbox-faces-list">
              {uniqueFaces.map((face) => (
                <button
                  key={face.key}
                  type="button"
                  className={`lightbox-face-btn ${face.isActivePerson ? 'active' : ''}`}
                  onClick={() => onSelectFace?.(face)}
                  onMouseEnter={() => setHoveredFaceKey(face.key)}
                  onMouseLeave={() => setHoveredFaceKey(null)}
                  onFocus={() => setHoveredFaceKey(face.key)}
                  onBlur={() => setHoveredFaceKey(null)}
                  title={`Show all ${face.matchCount} photos & videos of ${face.label}`}
                  aria-label={`Show all ${face.matchCount} photos and videos of ${face.label}`}
                >
                  <img src={face.crop} alt={face.label} />
                  <span className="lightbox-face-count">{face.matchCount}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="lightbox-bottom">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 13, color: '#d6d3d1', flexWrap: 'wrap' }}>
            <span>
              {isVideo
                ? uniqueFaces.length > 0
                  ? `Video · ${uniqueFaces.length} ${uniqueFaces.length === 1 ? 'face' : 'faces'}`
                  : 'Video'
                : photo.faces
                  ? `${uniqueFaces.length} ${uniqueFaces.length === 1 ? 'face' : 'faces'}`
                  : 'Scanning…'}
            </span>
            {photo.width && photo.height && (
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: '#a8a29e' }}>
                {photo.width}×{photo.height}
              </span>
            )}
            {photo.size && (
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: '#a8a29e' }}>
                {formatBytes(photo.size)}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className="dock-btn"
              onClick={() => onToggleSelect(photo.id)}
              style={{
                background: selected ? 'var(--sage)' : 'rgba(255,255,255,0.12)',
              }}
            >
              <Check size={15} />
              {selected ? 'Selected' : 'Select'}
            </button>
            <button type="button" className="dock-btn dock-btn-primary" onClick={() => onDownload(photo)}>
              <Download size={15} />
              Download original
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
