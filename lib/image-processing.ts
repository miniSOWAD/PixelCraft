export type ShapeTool = 'freehand' | 'rectangle' | 'ellipse';
export type MaskAction = 'keep' | 'remove';
export type FitMode = 'contain' | 'cover' | 'stretch';
export type OutputFormat = 'image/jpeg' | 'image/png' | 'image/webp';

export type Point = { x: number; y: number };
export type ShapeSelection = {
  tool: ShapeTool;
  points: Point[];
};

function drawShapePath(ctx: CanvasRenderingContext2D, selection: ShapeSelection) {
  const points = selection.points;
  if (points.length < 2) return false;

  ctx.beginPath();
  if (selection.tool === 'rectangle') {
    const first = points[0];
    const last = points[points.length - 1];
    const left = Math.min(first.x, last.x);
    const top = Math.min(first.y, last.y);
    const width = Math.abs(last.x - first.x);
    const height = Math.abs(last.y - first.y);
    if (width < 1 || height < 1) return false;
    ctx.rect(left, top, width, height);
  } else if (selection.tool === 'ellipse') {
    const first = points[0];
    const last = points[points.length - 1];
    const left = Math.min(first.x, last.x);
    const top = Math.min(first.y, last.y);
    const width = Math.abs(last.x - first.x);
    const height = Math.abs(last.y - first.y);
    if (width < 1 || height < 1) return false;
    ctx.ellipse(left + width / 2, top + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
  } else {
    ctx.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index += 1) {
      ctx.lineTo(points[index].x, points[index].y);
    }
    ctx.closePath();
  }
  return true;
}

export function renderImageCanvas(options: {
  source: HTMLImageElement;
  width: number;
  height: number;
  fit: FitMode;
  selection: ShapeSelection | null;
  maskAction: MaskAction;
  format: OutputFormat;
  maxSide?: number;
}) {
  const {
    source,
    width,
    height,
    fit,
    selection,
    maskAction,
    format,
    maxSide,
  } = options;

  const validWidth = Math.max(1, Math.round(width));
  const validHeight = Math.max(1, Math.round(height));
  const scale = maxSide ? Math.min(1, maxSide / Math.max(validWidth, validHeight)) : 1;
  const canvasWidth = Math.max(1, Math.round(validWidth * scale));
  const canvasHeight = Math.max(1, Math.round(validHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser could not create an image canvas.');

  if (format === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  }

  const sourceWidth = source.naturalWidth;
  const sourceHeight = source.naturalHeight;
  let scaleX = canvasWidth / sourceWidth;
  let scaleY = canvasHeight / sourceHeight;
  let offsetX = 0;
  let offsetY = 0;

  if (fit === 'contain' || fit === 'cover') {
    const uniformScale = fit === 'contain'
      ? Math.min(canvasWidth / sourceWidth, canvasHeight / sourceHeight)
      : Math.max(canvasWidth / sourceWidth, canvasHeight / sourceHeight);
    scaleX = uniformScale;
    scaleY = uniformScale;
    offsetX = (canvasWidth - sourceWidth * uniformScale) / 2;
    offsetY = (canvasHeight - sourceHeight * uniformScale) / 2;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, offsetX, offsetY, sourceWidth * scaleX, sourceHeight * scaleY);

  if (selection && selection.points.length >= 2) {
    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, offsetX, offsetY);
    if (drawShapePath(ctx, selection)) {
      ctx.globalCompositeOperation = maskAction === 'keep' ? 'destination-in' : 'destination-out';
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
    ctx.restore();
  }

  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement, format: OutputFormat, quality = 0.92) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('The browser could not export this image. Try another format.'));
      },
      format,
      quality,
    );
  });
}

export async function encodeWithinTarget(
  startingCanvas: HTMLCanvasElement,
  format: OutputFormat,
  targetBytes: number,
  allowDimensionReduction: boolean,
  onProgress?: (message: string) => void,
) {
  if (format === 'image/png') {
    let workingCanvas = startingCanvas;
    let blob = await canvasToBlob(workingCanvas, format);
    let pass = 0;
    while (blob.size > targetBytes && allowDimensionReduction && pass < 10 && workingCanvas.width > 96 && workingCanvas.height > 96) {
      onProgress?.('Reducing dimensions to fit the PNG target…');
      const ratio = targetBytes / Math.max(1, blob.size);
      const factor = Math.max(0.55, Math.min(0.88, Math.sqrt(ratio) * 0.88));
      const smaller = document.createElement('canvas');
      smaller.width = Math.max(96, Math.round(workingCanvas.width * factor));
      smaller.height = Math.max(96, Math.round(workingCanvas.height * factor));
      const smallerContext = smaller.getContext('2d');
      if (!smallerContext) break;
      smallerContext.imageSmoothingEnabled = true;
      smallerContext.imageSmoothingQuality = 'high';
      smallerContext.drawImage(workingCanvas, 0, 0, smaller.width, smaller.height);
      workingCanvas = smaller;
      blob = await canvasToBlob(workingCanvas, format);
      pass += 1;
    }
    return { blob, canvas: workingCanvas, metTarget: blob.size <= targetBytes };
  }

  let workingCanvas = startingCanvas;
  let bestBlob: Blob | null = null;
  let lowestQualityBlob: Blob | null = null;
  let pass = 0;

  while (pass < (allowDimensionReduction ? 9 : 1)) {
    let low = 0.08;
    let high = 0.96;
    let passBest: Blob | null = null;
    let lowCandidate: Blob | null = null;

    for (let attempt = 0; attempt < 9; attempt += 1) {
      const quality = attempt === 0 ? high : (low + high) / 2;
      onProgress?.(`Finding a quality level that fits (${Math.min(attempt + 1, 9)}/9)…`);
      const blob = await canvasToBlob(workingCanvas, format, quality);
      if (quality <= 0.12) lowCandidate = blob;
      if (blob.size <= targetBytes) {
        passBest = blob;
        low = quality;
      } else {
        high = quality;
      }
      if (attempt === 0 && blob.size <= targetBytes) {
        passBest = blob;
        low = quality;
      }
    }

    if (passBest) {
      bestBlob = passBest;
      break;
    }
    lowestQualityBlob = lowCandidate ?? await canvasToBlob(workingCanvas, format, 0.08);

    if (!allowDimensionReduction || workingCanvas.width <= 96 || workingCanvas.height <= 96) {
      break;
    }

    pass += 1;
    const sizeRatio = targetBytes / Math.max(1, lowestQualityBlob.size);
    const factor = Math.max(0.55, Math.min(0.88, Math.sqrt(sizeRatio) * 0.88));
    const smaller = document.createElement('canvas');
    smaller.width = Math.max(96, Math.round(workingCanvas.width * factor));
    smaller.height = Math.max(96, Math.round(workingCanvas.height * factor));
    const smallerContext = smaller.getContext('2d');
    if (!smallerContext) break;
    smallerContext.imageSmoothingEnabled = true;
    smallerContext.imageSmoothingQuality = 'high';
    smallerContext.drawImage(workingCanvas, 0, 0, smaller.width, smaller.height);
    workingCanvas = smaller;
  }

  const blob = bestBlob ?? lowestQualityBlob ?? await canvasToBlob(workingCanvas, format, 0.08);
  return { blob, canvas: workingCanvas, metTarget: blob.size <= targetBytes };
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function fileExtension(format: OutputFormat) {
  if (format === 'image/jpeg') return 'jpg';
  if (format === 'image/png') return 'png';
  return 'webp';
}
