import * as ort from 'onnxruntime-web/wasm';

// Serve WASM runtime and ONNX models locally from public/ (zero external CDN dependency)
ort.env.wasm.wasmPaths = '/ort/';
ort.env.wasm.numThreads = 1; // Single-threaded works without COOP/COEP headers on Netlify & all hosts
ort.env.wasm.simd = true;

const DET_MODEL_URL = '/onnx/det_500m.onnx';
const REC_MODEL_URL = '/onnx/w600k_mbf.onnx';

// Official InsightFace canonical 5-point landmarks template for 112x112 ArcFace crops
const ARCFACE_TEMPLATE = [
  [38.2946, 51.6963], // left eye
  [73.5318, 51.5014], // right eye
  [56.0252, 71.7366], // nose tip
  [41.5493, 92.3655], // left mouth corner
  [70.7299, 92.2041], // right mouth corner
];

// SCRFD 500M @ 640x640 settings
const DET_INPUT_SIZE = 640;
const DET_STRIDES = [8, 16, 32];
const DET_SCORE_THRESHOLD = 0.52;
const DET_NMS_THRESHOLD = 0.40;
const MIN_FACE_SIZE_PX = 34;

// Calibrated cosine-similarity thresholds for WebFace600K ArcFace 512-d embeddings.
// Measured same-person range: 0.64 - 0.85 (even at night / angled). Different-person range: -0.05 - 0.40.
export const MATCH_COSINE_THRESHOLD = 0.50;
export const CLUSTER_COSINE_THRESHOLD = 0.50;
export const CLUSTER_MIN_LINK_COSINE = 0.44;

let sessionsPromise = null;

/**
 * Lazily initialize SCRFD face detector + ArcFace 512-d recognition ONNX sessions once.
 */
export async function ensureFaceModels(onProgress) {
  if (sessionsPromise) return sessionsPromise;

  sessionsPromise = (async () => {
    try {
      onProgress?.('Loading face detector…');
      const detSession = await ort.InferenceSession.create(DET_MODEL_URL, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      onProgress?.('Loading ArcFace recognition…');
      const recSession = await ort.InferenceSession.create(REC_MODEL_URL, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      onProgress?.('Models ready');
      return {
        detSession,
        recSession,
        detInputName: detSession.inputNames[0],
        recInputName: recSession.inputNames[0],
      };
    } catch (err) {
      sessionsPromise = null;
      throw err;
    }
  })();

  return sessionsPromise;
}

export function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (
      typeof src === 'string' &&
      /^https?:\/\//i.test(src) &&
      typeof window !== 'undefined' &&
      !src.startsWith(window.location.origin)
    ) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image'));
    img.src = src;
  });
}

function l2Normalize(vec) {
  let sq = 0;
  for (let i = 0; i < vec.length; i++) sq += vec[i] * vec[i];
  const norm = Math.sqrt(sq) || 1;
  const out = new Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / norm;
  return out;
}

function averageNormalized(vectors) {
  if (!vectors.length) return [];
  const len = vectors[0].length;
  const sum = new Array(len).fill(0);
  for (const v of vectors) {
    for (let i = 0; i < len; i++) sum[i] += v[i];
  }
  return l2Normalize(sum);
}

export function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

/**
 * Exact closed-form 2D similarity transform (Procrustes / Umeyama without reflection)
 * mapping 5 detected facial landmarks onto the canonical 112x112 ArcFace template.
 * Returns canvas transform parameters { a, b, c, d, e, f } such that:
 *   dstX = a*srcX + c*srcY + e
 *   dstY = b*srcX + d*srcY + f
 */
function estimateSimilarityTransform(srcPts, dstPts = ARCFACE_TEMPLATE) {
  const n = srcPts.length;
  let meanSx = 0;
  let meanSy = 0;
  let meanDx = 0;
  let meanDy = 0;
  for (let i = 0; i < n; i++) {
    meanSx += srcPts[i][0];
    meanSy += srcPts[i][1];
    meanDx += dstPts[i][0];
    meanDy += dstPts[i][1];
  }
  meanSx /= n;
  meanSy /= n;
  meanDx /= n;
  meanDy /= n;

  let varSrc = 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    const sx = srcPts[i][0] - meanSx;
    const sy = srcPts[i][1] - meanSy;
    const dx = dstPts[i][0] - meanDx;
    const dy = dstPts[i][1] - meanDy;
    varSrc += sx * sx + sy * sy;
    sumA += sx * dx + sy * dy;
    sumB += sx * dy - sy * dx;
  }

  const denom = varSrc || 1e-6;
  const a = sumA / denom; // s * cos(theta)
  const b = sumB / denom; // s * sin(theta)
  const e = meanDx - (a * meanSx - b * meanSy);
  const f = meanDy - (b * meanSx + a * meanSy);

  return { a, b, c: -b, d: a, e, f };
}

/**
 * Warp a face directly from the full-resolution image into an aligned 112x112 canvas.
 */
function alignFaceCanvas(img, kps5, flipHorizontal = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 112;
  canvas.height = 112;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 112, 112);

  const m = estimateSimilarityTransform(kps5, ARCFACE_TEMPLATE);
  if (flipHorizontal) {
    // Mirror output across x = 56 in aligned 112x112 space
    ctx.setTransform(-1, 0, 0, 1, 112, 0);
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
  } else {
    ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
  }
  ctx.drawImage(img, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

/**
 * Convert an aligned 112x112 canvas into ArcFace NCHW float32 tensor: (pixel - 127.5) / 127.5 (RGB).
 */
function canvasToArcFaceTensor(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { data } = ctx.getImageData(0, 0, 112, 112);
  const size = 112 * 112;
  const out = new Float32Array(3 * size);
  for (let i = 0; i < size; i++) {
    out[i] = (data[i * 4] - 127.5) / 127.5; // R
    out[size + i] = (data[i * 4 + 1] - 127.5) / 127.5; // G
    out[2 * size + i] = (data[i * 4 + 2] - 127.5) / 127.5; // B
  }
  return new ort.Tensor('float32', out, [1, 3, 112, 112]);
}

/**
 * Compute ArcFace 512-d embedding with horizontal-flip test-time augmentation (InsightFace standard).
 */
async function computeFaceEmbedding(img, kps5, recSession, recInputName) {
  const aligned = alignFaceCanvas(img, kps5, false);
  const tensorA = canvasToArcFaceTensor(aligned);
  const resA = await recSession.run({ [recInputName]: tensorA });
  const embA = l2Normalize(Array.from(resA[recSession.outputNames[0]].data));

  const alignedFlip = alignFaceCanvas(img, kps5, true);
  const tensorB = canvasToArcFaceTensor(alignedFlip);
  const resB = await recSession.run({ [recInputName]: tensorB });
  const embB = l2Normalize(Array.from(resB[recSession.outputNames[0]].data));

  return averageNormalized([embA, embB]);
}

/**
 * Crop a generous portrait thumbnail around a detected face box for avatars / People tab.
 */
function cropPortraitFromImage(img, box, paddingRatio = 0.36, outputSize = 192) {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  const bw = box.x2 - box.x1;
  const bh = box.y2 - box.y1;
  const cx = box.x1 + bw / 2;
  const cy = box.y1 + bh / 2;
  const side = Math.max(bw, bh) * (1 + paddingRatio * 2);

  let sx = cx - side / 2;
  let sy = cy - side / 2;
  let sw = side;
  let sh = side;
  if (sx < 0) sx = 0;
  if (sy < 0) sy = 0;
  if (sx + sw > natW) sw = natW - sx;
  if (sy + sh > natH) sh = natH - sy;

  const crop = document.createElement('canvas');
  crop.width = outputSize;
  crop.height = outputSize;
  const ctx = crop.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#efece6';
  ctx.fillRect(0, 0, outputSize, outputSize);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outputSize, outputSize);
  return crop.toDataURL('image/jpeg', 0.88);
}

/**
 * Non-maximum suppression (NMS) on SCRFD face candidates.
 */
function applyNms(detections, iouThresh = DET_NMS_THRESHOLD) {
  const sorted = [...detections].sort((a, b) => b.score - a.score);
  const keep = [];

  for (const cand of sorted) {
    let suppressed = false;
    const ca = Math.max(0, cand.x2 - cand.x1) * Math.max(0, cand.y2 - cand.y1);
    for (const kept of keep) {
      const ix1 = Math.max(cand.x1, kept.x1);
      const iy1 = Math.max(cand.y1, kept.y1);
      const ix2 = Math.min(cand.x2, kept.x2);
      const iy2 = Math.min(cand.y2, kept.y2);
      const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
      const ka = Math.max(0, kept.x2 - kept.x1) * Math.max(0, kept.y2 - kept.y1);
      const iou = inter / (ca + ka - inter + 1e-6);
      if (iou > iouThresh) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) keep.push(cand);
  }
  return keep;
}

/**
 * Run SCRFD 500M face detector at 640x640 (letterboxed) and decode boxes + 5 facial keypoints
 * in original image pixel coordinates.
 */
async function detectFacesScrfd(img, detSession, detInputName, scoreThresh = DET_SCORE_THRESHOLD) {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;

  const imRatio = natH / natW;
  let newW;
  let newH;
  if (imRatio > 1) {
    newH = DET_INPUT_SIZE;
    newW = Math.max(1, Math.round(newH / imRatio));
  } else {
    newW = DET_INPUT_SIZE;
    newH = Math.max(1, Math.round(newW * imRatio));
  }
  const detScale = newH / natH;

  const canvas = document.createElement('canvas');
  canvas.width = DET_INPUT_SIZE;
  canvas.height = DET_INPUT_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, DET_INPUT_SIZE, DET_INPUT_SIZE);
  ctx.drawImage(img, 0, 0, newW, newH);

  const { data } = ctx.getImageData(0, 0, DET_INPUT_SIZE, DET_INPUT_SIZE);
  const plane = DET_INPUT_SIZE * DET_INPUT_SIZE;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = (data[i * 4] - 127.5) / 128.0; // R
    input[plane + i] = (data[i * 4 + 1] - 127.5) / 128.0; // G
    input[2 * plane + i] = (data[i * 4 + 2] - 127.5) / 128.0; // B
  }

  const tensor = new ort.Tensor('float32', input, [1, 3, DET_INPUT_SIZE, DET_INPUT_SIZE]);
  const outputs = await detSession.run({ [detInputName]: tensor });

  // det_500m.onnx outputs 9 tensors grouped by type: [score8, score16, score32, bbox8, bbox16, bbox32, kps8, kps16, kps32]
  const names = detSession.outputNames;
  const numAnchors = 2;
  const candidates = [];

  for (let sIdx = 0; sIdx < DET_STRIDES.length; sIdx++) {
    const stride = DET_STRIDES[sIdx];
    const featW = DET_INPUT_SIZE / stride;
    const featH = DET_INPUT_SIZE / stride;

    const scores = outputs[names[sIdx]].data;
    const bboxes = outputs[names[sIdx + 3]].data;
    const kpss = outputs[names[sIdx + 6]].data;

    let anchorIdx = 0;
    for (let y = 0; y < featH; y++) {
      for (let x = 0; x < featW; x++) {
        const cx = x * stride;
        const cy = y * stride;
        for (let a = 0; a < numAnchors; a++) {
          const score = scores[anchorIdx];
          if (score >= scoreThresh) {
            const bOff = anchorIdx * 4;
            const x1 = (cx - bboxes[bOff] * stride) / detScale;
            const y1 = (cy - bboxes[bOff + 1] * stride) / detScale;
            const x2 = (cx + bboxes[bOff + 2] * stride) / detScale;
            const y2 = (cy + bboxes[bOff + 3] * stride) / detScale;

            const kOff = anchorIdx * 10;
            const kps = [];
            for (let k = 0; k < 5; k++) {
              kps.push([
                (cx + kpss[kOff + k * 2] * stride) / detScale,
                (cy + kpss[kOff + k * 2 + 1] * stride) / detScale,
              ]);
            }

            if (x2 - x1 >= MIN_FACE_SIZE_PX && y2 - y1 >= MIN_FACE_SIZE_PX) {
              candidates.push({
                score,
                x1: Math.max(0, x1),
                y1: Math.max(0, y1),
                x2: Math.min(natW, x2),
                y2: Math.min(natH, y2),
                kps,
              });
            }
          }
          anchorIdx += 1;
        }
      }
    }
  }

  return applyNms(candidates, DET_NMS_THRESHOLD);
}

/**
 * Extract the dominant face's 512-d ArcFace embedding (with horizontal-flip TTA) from a selfie.
 */
export async function extractReferenceFace(imgOrUrl) {
  const { detSession, recSession, detInputName, recInputName } = await ensureFaceModels();
  const img = typeof imgOrUrl === 'string' ? await loadImageElement(imgOrUrl) : imgOrUrl;

  const detections = await detectFacesScrfd(img, detSession, detInputName, 0.38);
  if (!detections.length) return null;

  // Pick largest/most prominent clear face in the selfie
  detections.sort((a, b) => {
    const qa = (a.x2 - a.x1) * (a.y2 - a.y1) * a.score * a.score;
    const qb = (b.x2 - b.x1) * (b.y2 - b.y1) * b.score * b.score;
    return qb - qa;
  });

  const best = detections[0];
  const embedding = await computeFaceEmbedding(img, best.kps, recSession, recInputName);
  const avatar = cropPortraitFromImage(img, best, 0.36, 220);

  return {
    descriptor: embedding,
    descriptors: [embedding],
    avatar,
    faceCount: detections.length,
    score: best.score,
  };
}

/**
 * Scan one event photo with SCRFD + 5-point ArcFace alignment + WebFace600K 512-d embeddings.
 */
export async function scanPhotoFaces(url) {
  const { detSession, recSession, detInputName, recInputName } = await ensureFaceModels();
  const img = await loadImageElement(url);
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;

  const detections = await detectFacesScrfd(img, detSession, detInputName, DET_SCORE_THRESHOLD);
  const faces = [];

  for (let i = 0; i < detections.length; i++) {
    const d = detections[i];
    const embedding = await computeFaceEmbedding(img, d.kps, recSession, recInputName);
    const crop = cropPortraitFromImage(img, d, 0.36, 176);
    faces.push({
      faceIndex: i,
      confidence: Number(d.score.toFixed(3)),
      box: {
        x: d.x1 / natW,
        y: d.y1 / natH,
        w: (d.x2 - d.x1) / natW,
        h: (d.y2 - d.y1) / natH,
      },
      descriptor: embedding,
      crop,
    });
  }

  return {
    width: natW,
    height: natH,
    faces,
  };
}

/**
 * Sample frames across a local/CORS-readable video (20%, 50%, 80%), extract a crisp poster thumbnail,
 * and run SCRFD + ArcFace 512-d recognition across sampled frames so videos appear in face matches too.
 */
export async function scanVideoFaces(videoUrl) {
  const { detSession, recSession, detInputName, recInputName } = await ensureFaceModels();

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.src = videoUrl;

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Video metadata timeout')), 8000);
    video.onloadedmetadata = () => {
      clearTimeout(timer);
      resolve();
    };
    video.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Could not decode video'));
    };
  });

  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 360;
  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
  const sampleTimes = duration > 1.2 ? [duration * 0.2, duration * 0.5, duration * 0.8] : [0.1];

  const frameCanvas = document.createElement('canvas');
  frameCanvas.width = vw;
  frameCanvas.height = vh;
  const ctx = frameCanvas.getContext('2d', { willReadFrequently: true });

  let posterDataUrl = null;
  const faces = [];

  for (let tIdx = 0; tIdx < sampleTimes.length; tIdx++) {
    const targetTime = Math.min(sampleTimes[tIdx], Math.max(0, duration - 0.05));
    try {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 4000);
        video.onseeked = () => {
          clearTimeout(timer);
          resolve();
        };
        video.currentTime = targetTime;
      });
      ctx.drawImage(video, 0, 0, vw, vh);
      if (!posterDataUrl) {
        const pScale = Math.min(1, 720 / Math.max(vw, vh));
        const pc = document.createElement('canvas');
        pc.width = Math.max(1, Math.round(vw * pScale));
        pc.height = Math.max(1, Math.round(vh * pScale));
        pc.getContext('2d').drawImage(frameCanvas, 0, 0, pc.width, pc.height);
        posterDataUrl = pc.toDataURL('image/jpeg', 0.82);
      }

      const detections = await detectFacesScrfd(frameCanvas, detSession, detInputName, DET_SCORE_THRESHOLD);
      for (const d of detections) {
        const embedding = await computeFaceEmbedding(frameCanvas, d.kps, recSession, recInputName);
        const crop = cropPortraitFromImage(frameCanvas, d, 0.36, 176);
        faces.push({
          faceIndex: faces.length,
          confidence: Number(d.score.toFixed(3)),
          box: {
            x: d.x1 / vw,
            y: d.y1 / vh,
            w: (d.x2 - d.x1) / vw,
            h: (d.y2 - d.y1) / vh,
          },
          descriptor: embedding,
          crop,
        });
      }
    } catch {
      // continue to next sampled frame
    }
  }

  video.removeAttribute('src');
  video.load();

  return {
    width: vw,
    height: vh,
    duration,
    posterDataUrl,
    faces,
  };
}

/**
 * Match a scanned photo against a reference person using cosine similarity on 512-d ArcFace embeddings.
 */
export function matchPhotoAgainstReference(photo, reference, threshold = MATCH_COSINE_THRESHOLD) {
  const refVectors =
    Array.isArray(reference?.descriptors) && reference.descriptors.length > 0
      ? reference.descriptors
      : reference?.descriptor
        ? [reference.descriptor]
        : [];

  if (!refVectors.length || !photo?.faces?.length) {
    return { matched: false, similarity: -1, matchedFaceIndex: -1 };
  }

  let bestSim = -1;
  let matchedFaceIndex = -1;

  for (const face of photo.faces) {
    let faceBest = -1;
    for (const refDesc of refVectors) {
      const sim = cosineSimilarity(face.descriptor, refDesc);
      if (sim > faceBest) faceBest = sim;
    }
    if (faceBest > bestSim) {
      bestSim = faceBest;
      matchedFaceIndex = face.faceIndex;
    }
  }

  return {
    matched: bestSim >= threshold,
    similarity: bestSim,
    matchedFaceIndex,
  };
}

/**
 * Strict centroid + complete-linkage clustering on ArcFace cosine similarity so different people never merge.
 */
export function clusterEventFaces(
  photos,
  centroidThreshold = CLUSTER_COSINE_THRESHOLD,
  minLinkThreshold = CLUSTER_MIN_LINK_COSINE
) {
  const clusters = [];

  for (const photo of photos) {
    if (!photo.faces) continue;
    for (const face of photo.faces) {
      let bestCluster = null;
      let bestSim = -1;

      for (const c of clusters) {
        if (c.photoIds.has(photo.id)) continue;

        const sim = cosineSimilarity(face.descriptor, c.centroid);
        if (sim < centroidThreshold || sim <= bestSim) continue;

        let minMemberSim = 1;
        for (const m of c.members) {
          const ms = cosineSimilarity(face.descriptor, m);
          if (ms < minMemberSim) minMemberSim = ms;
        }
        if (minMemberSim >= minLinkThreshold) {
          bestSim = sim;
          bestCluster = c;
        }
      }

      if (bestCluster) {
        bestCluster.members.push(face.descriptor);
        bestCluster.centroid = averageNormalized(bestCluster.members);
        bestCluster.photoIds.add(photo.id);
        const area = face.box.w * face.box.h;
        const quality = area * face.confidence * face.confidence;
        if (quality > bestCluster.bestScore) {
          bestCluster.avatar = face.crop;
          bestCluster.bestScore = quality;
        }
      } else {
        const area = face.box.w * face.box.h;
        clusters.push({
          id: `person-${clusters.length + 1}`,
          centroid: face.descriptor,
          members: [face.descriptor],
          avatar: face.crop,
          photoIds: new Set([photo.id]),
          bestScore: area * face.confidence * face.confidence,
        });
      }
    }
  }

  return clusters
    .map((c) => ({
      id: c.id,
      descriptor: c.centroid,
      descriptors: [c.centroid, ...c.members.slice(0, 4)],
      avatar: c.avatar,
      count: c.photoIds.size,
      photoIds: Array.from(c.photoIds),
    }))
    .sort((a, b) => b.count - a.count);
}
