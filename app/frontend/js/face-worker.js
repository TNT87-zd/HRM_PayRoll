let anglesFromMatrix;
let model;

function selectPrimarySubject(landmarksList, matricesList) {
  const count = landmarksList.length;
  if (count === 0) return { count: 0, competingCount: 0, secondaryBboxes: [] };

  const items = landmarksList.map((points, idx) => {
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const w = Math.max(0.01, Math.max(...xs) - minX);
    const h = Math.max(0.01, Math.max(...ys) - minY);
    const area = w * h;
    const cx = minX + 0.5 * w;
    const cy = minY + 0.5 * h;
    const dx = (cx - 0.5) / 0.5;
    const dy = (cy - 0.48) / 0.5;
    const distSq = dx * dx + dy * dy;
    const dist = Math.sqrt(distSq);
    const priority = area * Math.exp(-1.1 * distSq);
    const angles = matricesList[idx] ? anglesFromMatrix(matricesList[idx].data) : undefined;
    return { idx, bbox: [minX, minY, w, h], area, dist, priority, angles };
  });

  if (count === 1) {
    return {
      count: 1,
      competingCount: 1,
      angles: items[0].angles,
      bbox: items[0].bbox,
      secondaryBboxes: [],
    };
  }

  const maxArea = Math.max(...items.map((it) => it.area));
  const relevant = items
    .filter((it) => it.area >= maxArea * 0.14)
    .sort((a, b) => b.priority - a.priority);
  const primary = relevant[0] || items[0];
  const secondaryBboxes = items.filter((it) => it.idx !== primary.idx).map((it) => it.bbox);

  if (relevant.length <= 1) {
    return {
      count,
      competingCount: 1,
      angles: primary.angles,
      bbox: primary.bbox,
      secondaryBboxes,
    };
  }

  const runner = relevant[1];
  const areaRatio = primary.area / Math.max(runner.area, 1e-6);
  const centerRadius = 0.44;
  const primaryCentered = primary.dist <= centerRadius;
  const runnerCentered = runner.dist <= centerRadius;

  let competingCount = 2;
  if (areaRatio >= 1.65 || (primaryCentered && !runnerCentered && areaRatio >= 1.1)) {
    competingCount = 1;
  } else {
    competingCount = Math.max(
      2,
      relevant.filter(
        (it) =>
          it.area >= primary.area / 1.65 && (it.dist <= centerRadius || !primaryCentered),
      ).length,
    );
  }

  return {
    count,
    competingCount,
    angles: primary.angles,
    bbox: primary.bbox,
    secondaryBboxes,
  };
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      const { FaceLandmarker, FilesetResolver } = await import(
        '/vendor/mediapipe/vision_bundle.mjs'
      );
      ({ anglesFromMatrix } = await import('./face-capture-core.mjs'));
      const files = await FilesetResolver.forVisionTasks('/vendor/mediapipe/wasm');
      model = await FaceLandmarker.createFromOptions(files, {
        baseOptions: {
          modelAssetPath: '/api/face-assets/face_landmarker.task',
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numFaces: 3,
        outputFacialTransformationMatrixes: true,
        minFaceDetectionConfidence: 0.55,
        minFacePresenceConfidence: 0.55,
      });
      self.postMessage({ type: 'ready' });
    } else if (data.type === 'frame') {
      try {
        const result = model.detectForVideo(data.image, data.timestamp);
        const summary = selectPrimarySubject(
          result.faceLandmarks || [],
          result.facialTransformationMatrixes || [],
        );
        self.postMessage({ type: 'frame', ...summary });
      } finally {
        data.image.close();
      }
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
};
