'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type PointerEvent,
} from 'react';
import {
  ArrowDownToLine,
  ArrowLeftRight,
  Check,
  ChevronDown,
  Circle,
  Crop,
  FileImage,
  ImagePlus,
  Lock,
  Maximize2,
  MousePointer2,
  RefreshCw,
  RotateCcw,
  Scissors,
  ShieldCheck,
  Sparkles,
  Target,
  Upload,
  WandSparkles,
  X,
} from 'lucide-react';
import {
  canvasToBlob,
  encodeWithinTarget,
  fileExtension,
  formatBytes,
  renderImageCanvas,
  type FitMode,
  type MaskAction,
  type OutputFormat,
  type Point,
  type ShapeSelection,
  type ShapeTool,
} from '@/lib/image-processing';

type EditorMode = 'resize' | 'compress' | 'shape';
type SourceInfo = {
  name: string;
  width: number;
  height: number;
  size: number;
  type: string;
};
type ExportInfo = {
  name: string;
  size: number;
  width: number;
  height: number;
  metTarget: boolean | null;
};

const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_DIMENSION = 12000;

const PRESETS = [
  { label: 'Square', width: 300, height: 300 },
  { label: 'Banner', width: 600, height: 200 },
  { label: 'HD', width: 1920, height: 1080 },
  { label: 'Portrait', width: 1080, height: 1350 },
  { label: 'Original', width: 0, height: 0 },
];

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The browser could not read this image format.'));
    image.src = url;
  });
}

function getFriendlyError(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong while processing the image.';
}

function formatName(name: string) {
  const cleaned = name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9-_]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'pixelcraft-image';
}

function getPoint(event: PointerEvent<HTMLCanvasElement>, sourceWidth: number, sourceHeight: number): Point {
  const rect = event.currentTarget.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(sourceWidth, ((event.clientX - rect.left) / rect.width) * sourceWidth)),
    y: Math.max(0, Math.min(sourceHeight, ((event.clientY - rect.top) / rect.height) * sourceHeight)),
  };
}

function drawSelectionOutline(
  canvas: HTMLCanvasElement,
  selection: ShapeSelection | null,
  sourceWidth: number,
  sourceHeight: number,
) {
  const ctx = canvas.getContext('2d');
  if (!ctx || !selection || selection.points.length < 2) return;
  ctx.save();
  ctx.scale(canvas.width / sourceWidth, canvas.height / sourceHeight);
  ctx.beginPath();
  const points = selection.points;
  if (selection.tool === 'rectangle') {
    const first = points[0];
    const last = points[points.length - 1];
    ctx.rect(
      Math.min(first.x, last.x),
      Math.min(first.y, last.y),
      Math.abs(last.x - first.x),
      Math.abs(last.y - first.y),
    );
  } else if (selection.tool === 'ellipse') {
    const first = points[0];
    const last = points[points.length - 1];
    const left = Math.min(first.x, last.x);
    const top = Math.min(first.y, last.y);
    const width = Math.abs(last.x - first.x);
    const height = Math.abs(last.y - first.y);
    ctx.ellipse(left + width / 2, top + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
  } else {
    ctx.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index += 1) ctx.lineTo(points[index].x, points[index].y);
    ctx.closePath();
  }
  ctx.fillStyle = 'rgba(91, 93, 245, 0.10)';
  ctx.fill();
  ctx.setLineDash([10, 7]);
  ctx.lineWidth = Math.max(2, sourceWidth / canvas.width * 2.2);
  ctx.strokeStyle = '#6865f4';
  ctx.stroke();
  ctx.restore();
}

export default function ImageEditor() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const sourceImageRef = useRef<HTMLImageElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const drawingRef = useRef<ShapeSelection | null>(null);

  const [mode, setMode] = useState<EditorMode>('resize');
  const [sourceInfo, setSourceInfo] = useState<SourceInfo | null>(null);
  const [imageVersion, setImageVersion] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [targetWidth, setTargetWidth] = useState(300);
  const [targetHeight, setTargetHeight] = useState(300);
  const [aspectLocked, setAspectLocked] = useState(true);
  const [fitMode, setFitMode] = useState<FitMode>('contain');
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('image/webp');

  const [targetSizeKb, setTargetSizeKb] = useState(100);
  const [allowDimensionReduction, setAllowDimensionReduction] = useState(true);

  const [shapeTool, setShapeTool] = useState<ShapeTool>('freehand');
  const [maskAction, setMaskAction] = useState<MaskAction>('keep');
  const [selection, setSelection] = useState<ShapeSelection | null>(null);
  const [draftSelection, setDraftSelection] = useState<ShapeSelection | null>(null);
  const [previewSize, setPreviewSize] = useState({ width: 1, height: 1 });
  const [exportInfo, setExportInfo] = useState<ExportInfo | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);

  const aspectRatio = useMemo(() => {
    if (!sourceInfo) return 1;
    return sourceInfo.width / sourceInfo.height;
  }, [sourceInfo]);

  const formattedTargetSize = useMemo(() => `${targetSizeKb} KB`, [targetSizeKb]);

  const clearDownload = useCallback(() => {
    setDownloadUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return null;
    });
    setExportInfo(null);
  }, []);

  const openFile = useCallback(async (file: File) => {
    setError('');
    setNotice('');
    if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|heic|heif|tif|tiff|avif|bmp|svg)$/i.test(file.name)) {
      setError('Please upload an image file.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError('This file is larger than 30 MB. Please choose a smaller image.');
      return;
    }

    setIsLoading(true);
    clearDownload();
    try {
      let image: HTMLImageElement;
      let imageUrl = URL.createObjectURL(file);
      try {
        image = await loadImage(imageUrl);
      } catch {
        URL.revokeObjectURL(imageUrl);
        const formData = new FormData();
        formData.append('file', file);
        const response = await fetch('/api/decode', { method: 'POST', body: formData });
        if (!response.ok) {
          const payload = await response.json().catch(() => ({ error: 'The image format is not supported.' }));
          throw new Error(payload.error || 'The image format is not supported.');
        }
        const decodedBlob = await response.blob();
        imageUrl = URL.createObjectURL(decodedBlob);
        image = await loadImage(imageUrl);
      }

      const width = image.naturalWidth;
      const height = image.naturalHeight;
      if (!width || !height || width * height > MAX_IMAGE_PIXELS) {
        URL.revokeObjectURL(imageUrl);
        throw new Error('This image is too large to edit safely. The maximum supported image area is 40 megapixels.');
      }
      if (Math.max(width, height) > MAX_DIMENSION) {
        URL.revokeObjectURL(imageUrl);
        throw new Error('The longest image side cannot exceed 12,000 pixels.');
      }

      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = imageUrl;
      sourceImageRef.current = image;
      setSourceInfo({ name: file.name, width, height, size: file.size, type: file.type || 'Image' });
      setTargetWidth(width);
      setTargetHeight(height);
      setAspectLocked(true);
      setFitMode('contain');
      setOutputFormat('image/webp');
      setSelection(null);
      setDraftSelection(null);
      drawingRef.current = null;
      setMode('resize');
      setImageVersion((version) => version + 1);
      setNotice('Image loaded. Your original file stays unchanged.');
    } catch (loadError) {
      setError(getFriendlyError(loadError));
    } finally {
      setIsLoading(false);
    }
  }, [clearDownload]);

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void openFile(file);
    event.target.value = '';
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void openFile(file);
  };

  useEffect(() => {
    const source = sourceImageRef.current;
    const canvas = previewCanvasRef.current;
    if (!source || !canvas || !sourceInfo) return;

    try {
      const viewWidth = mode === 'shape' ? sourceInfo.width : targetWidth;
      const viewHeight = mode === 'shape' ? sourceInfo.height : targetHeight;
      const rendered = renderImageCanvas({
        source,
        width: viewWidth,
        height: viewHeight,
        fit: mode === 'shape' ? 'stretch' : fitMode,
        selection,
        maskAction,
        format: outputFormat,
        maxSide: 1600,
      });
      canvas.width = rendered.width;
      canvas.height = rendered.height;
      const context = canvas.getContext('2d');
      if (context) {
        context.clearRect(0, 0, rendered.width, rendered.height);
        context.drawImage(rendered, 0, 0);
      }
      setPreviewSize({ width: rendered.width, height: rendered.height });
    } catch (renderError) {
      setError(getFriendlyError(renderError));
    }
  }, [imageVersion, sourceInfo, mode, targetWidth, targetHeight, fitMode, selection, maskAction, outputFormat]);

  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas || !sourceInfo) return;
    canvas.width = previewSize.width;
    canvas.height = previewSize.height;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    drawSelectionOutline(canvas, draftSelection ?? selection, sourceInfo.width, sourceInfo.height);
  }, [previewSize, draftSelection, selection, sourceInfo, mode]);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    };
  }, [downloadUrl]);

  const handleWidthChange = (value: string) => {
    const width = Math.max(1, Math.min(MAX_DIMENSION, Number.parseInt(value, 10) || 1));
    setTargetWidth(width);
    if (aspectLocked) setTargetHeight(Math.max(1, Math.min(MAX_DIMENSION, Math.round(width / aspectRatio))));
    clearDownload();
  };

  const handleHeightChange = (value: string) => {
    const height = Math.max(1, Math.min(MAX_DIMENSION, Number.parseInt(value, 10) || 1));
    setTargetHeight(height);
    if (aspectLocked) setTargetWidth(Math.max(1, Math.min(MAX_DIMENSION, Math.round(height * aspectRatio))));
    clearDownload();
  };

  const setPreset = (preset: (typeof PRESETS)[number]) => {
    const width = preset.width || sourceInfo?.width || 300;
    const height = preset.height || sourceInfo?.height || 300;
    setTargetWidth(width);
    setTargetHeight(height);
    setAspectLocked(preset.label === 'Original');
    clearDownload();
  };

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!sourceInfo) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = getPoint(event, sourceInfo.width, sourceInfo.height);
    const next: ShapeSelection = { tool: shapeTool, points: [point] };
    drawingRef.current = next;
    setDraftSelection(next);
  };

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = drawingRef.current;
    if (!current || !sourceInfo) return;
    const point = getPoint(event, sourceInfo.width, sourceInfo.height);
    let points: Point[];
    if (current.tool === 'freehand') {
      const previous = current.points[current.points.length - 1];
      const distance = Math.hypot(point.x - previous.x, point.y - previous.y);
      if (distance < Math.max(2, sourceInfo.width / 1200)) return;
      points = [...current.points, point];
    } else {
      points = [current.points[0], point];
    }
    const next = { ...current, points };
    drawingRef.current = next;
    setDraftSelection(next);
  };

  const finishDrawing = () => {
    const current = drawingRef.current;
    drawingRef.current = null;
    if (!current || current.points.length < 2) {
      setDraftSelection(null);
      return;
    }
    if (current.tool === 'freehand') {
      const first = current.points[0];
      const last = current.points[current.points.length - 1];
      if (Math.hypot(last.x - first.x, last.y - first.y) > 2) {
        current.points = [...current.points, first];
      }
    }
    setSelection(current);
    setDraftSelection(null);
    clearDownload();
  };

  const exportImage = async () => {
    const source = sourceImageRef.current;
    if (!source || !sourceInfo) return;
    setIsExporting(true);
    setError('');
    setNotice('');
    clearDownload();

    try {
      if (targetWidth * targetHeight > MAX_IMAGE_PIXELS) {
        throw new Error('The requested output is larger than 40 megapixels. Reduce the dimensions and try again.');
      }
      let canvas = renderImageCanvas({
        source,
        width: targetWidth,
        height: targetHeight,
        fit: fitMode,
        selection,
        maskAction,
        format: outputFormat,
      });
      let blob: Blob;
      let metTarget: boolean | null = null;

      if (mode === 'compress') {
        const targetBytes = Math.max(1, Math.round(targetSizeKb * 1024));
        const result = await encodeWithinTarget(
          canvas,
          outputFormat,
          targetBytes,
          allowDimensionReduction,
          setNotice,
        );
        blob = result.blob;
        canvas = result.canvas;
        metTarget = result.metTarget;
      } else {
        setNotice('Preparing your image…');
        blob = await canvasToBlob(canvas, outputFormat, 0.92);
      }

      const outputName = `${formatName(sourceInfo.name)}-${canvas.width}x${canvas.height}.${fileExtension(outputFormat)}`;
      const url = URL.createObjectURL(blob);
      setDownloadUrl(url);
      setExportInfo({ name: outputName, size: blob.size, width: canvas.width, height: canvas.height, metTarget });
      setNotice(
        mode === 'compress' && metTarget === false
          ? 'The image was exported, but the target size could not be reached with these settings. Try WebP or allow dimensions to shrink.'
          : 'Your image is ready to download.',
      );
    } catch (exportError) {
      setError(getFriendlyError(exportError));
      setNotice('');
    } finally {
      setIsExporting(false);
    }
  };

  const startOver = () => {
    sourceImageRef.current = null;
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    objectUrlRef.current = null;
    clearDownload();
    setSourceInfo(null);
    setSelection(null);
    setDraftSelection(null);
    setError('');
    setNotice('');
    setMode('resize');
  };

  const modeTabs = [
    { id: 'resize' as const, label: 'Resize', icon: Maximize2, desc: 'Exact dimensions' },
    { id: 'compress' as const, label: 'Compress', icon: Target, desc: 'Target file size' },
    { id: 'shape' as const, label: 'Shape', icon: Scissors, desc: 'Custom selection' },
  ];

  return (
    <main className="app-shell">
      <input ref={fileInputRef} className="visually-hidden" type="file" accept="image/*,.heic,.heif,.tif,.tiff,.avif,.bmp,.svg" onChange={handleInputChange} />
      <header className="topbar">
        <a className="brand" href="#top" aria-label="PixelCraft home">
          <span className="brand-mark"><WandSparkles size={19} strokeWidth={2.3} /></span>
          <span>pixelcraft<span className="brand-dot">.</span></span>
        </a>
        <div className="topbar-right">
          <span className="privacy-pill"><ShieldCheck size={14} /> Browser-based editing</span>
          <a className="top-link" href="#how-it-works">How it works</a>
        </div>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <div className="eyebrow"><Sparkles size={13} /> SIMPLE IMAGE WORKSPACE</div>
          <h1>Make every image<br /><span>fit perfectly.</span></h1>
          <p>Resize to exact dimensions, hit a file-size target, or draw a custom shape. All in one focused workspace.</p>
          <div className="hero-proof"><span><Check size={14} /> No account needed</span><span><Check size={14} /> Instant preview</span><span><Check size={14} /> Free to use</span></div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="art-glow" />
          <div className="art-card art-card-back"><div className="art-mini-grid"><i /><i /><i /><i /></div><span>WEBP</span></div>
          <div className="art-card art-card-main">
            <div className="art-picture"><div className="art-sun" /><div className="art-mountain-one" /><div className="art-mountain-two" /><div className="art-ground" /></div>
            <div className="art-controls"><span /><span /><span /></div>
          </div>
          <div className="art-chip art-chip-size"><Maximize2 size={13} /> 600 × 200</div>
          <div className="art-chip art-chip-weight"><Target size={13} /> 100 KB</div>
        </div>
      </section>

      {!sourceInfo ? (
        <section className="upload-section">
          <div
            className={`upload-card ${isDragging ? 'is-dragging' : ''}`}
            onDragOver={(event) => { event.preventDefault(); setIsDragging(true); }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
          >
            <div className="upload-icon"><ImagePlus size={27} /></div>
            <h2>{isLoading ? 'Opening your image…' : 'Drop an image to get started'}</h2>
            <p>or choose a file from your device</p>
            <button className="button button-primary upload-button" onClick={() => fileInputRef.current?.click()} disabled={isLoading}>
              {isLoading ? <RefreshCw className="spin" size={17} /> : <Upload size={17} />}
              {isLoading ? 'Loading image' : 'Choose image'}
            </button>
            <div className="upload-meta"><span>JPG</span><span>PNG</span><span>WEBP</span><span>GIF*</span><span>TIFF*</span><span>HEIC*</span></div>
            <small>*GIF is opened as a still frame. Additional formats depend on browser and server codec support.</small>
          </div>
          {error && <div className="alert alert-error"><X size={16} /> {error}</div>}
        </section>
      ) : (
        <section className="editor-section">
          <div className="editor-heading">
            <div>
              <div className="eyebrow eyebrow-dark">YOUR WORKSPACE</div>
              <h2>Image editor</h2>
              <p>Adjust your image and preview the result before exporting.</p>
            </div>
            <button className="button button-quiet" onClick={startOver}><RotateCcw size={15} /> Start over</button>
          </div>

          <div className="editor-grid">
            <section className="preview-panel panel">
              <div className="panel-topline">
                <div className="panel-title"><span className="panel-title-icon"><FileImage size={16} /></span><div><strong>Preview</strong><small>{mode === 'shape' ? 'Original canvas · draw your selection' : 'Live output preview'}</small></div></div>
                <span className="live-status"><i /> LIVE</span>
              </div>
              <div className="preview-area">
                <div className="canvas-stage">
                  <canvas ref={previewCanvasRef} className="preview-canvas" />
                  {mode === 'shape' && (
                    <canvas
                      ref={overlayCanvasRef}
                      className="drawing-canvas"
                      onPointerDown={handlePointerDown}
                      onPointerMove={handlePointerMove}
                      onPointerUp={finishDrawing}
                      onPointerCancel={finishDrawing}
                      aria-label="Draw a crop or removal shape over the image"
                    />
                  )}
                </div>
                {mode === 'shape' && !selection && !draftSelection && <div className="canvas-hint"><MousePointer2 size={14} /> Drag over the image to draw a selection</div>}
              </div>
              <div className="preview-footer">
                <div className="file-summary"><div className="file-thumb"><FileImage size={17} /></div><div><strong title={sourceInfo.name}>{sourceInfo.name}</strong><span>{sourceInfo.width.toLocaleString()} × {sourceInfo.height.toLocaleString()} px · {formatBytes(sourceInfo.size)}</span></div></div>
                <button className="icon-button" onClick={() => fileInputRef.current?.click()} aria-label="Replace image" title="Replace image"><RefreshCw size={16} /></button>
              </div>
            </section>

            <aside className="settings-panel panel">
              <div className="mode-tabs" role="tablist" aria-label="Editing modes">
                {modeTabs.map((tab) => {
                  const Icon = tab.icon;
                  return (
                    <button key={tab.id} className={`mode-tab ${mode === tab.id ? 'active' : ''}`} onClick={() => { setMode(tab.id); clearDownload(); }} role="tab" aria-selected={mode === tab.id}>
                      <Icon size={17} /><span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {mode === 'resize' && (
                <div className="settings-content">
                  <div className="section-heading"><div><h3>Dimensions</h3><p>Set the exact output size in pixels.</p></div><span className="mini-label">PX</span></div>
                  <div className="dimension-fields">
                    <label className="field"><span>Width</span><div className="input-unit"><input type="number" min="1" max={MAX_DIMENSION} value={targetWidth} onChange={(event) => handleWidthChange(event.target.value)} /><em>px</em></div></label>
                    <div className="dimension-link"><ArrowLeftRight size={15} /></div>
                    <label className="field"><span>Height</span><div className="input-unit"><input type="number" min="1" max={MAX_DIMENSION} value={targetHeight} onChange={(event) => handleHeightChange(event.target.value)} /><em>px</em></div></label>
                  </div>
                  <button className={`lock-row ${aspectLocked ? 'locked' : ''}`} onClick={() => setAspectLocked((value) => !value)}>
                    {aspectLocked ? <Lock size={14} /> : <ArrowLeftRight size={14} />}
                    <span>{aspectLocked ? 'Aspect ratio locked' : 'Aspect ratio unlocked'}</span>
                    <span className="lock-action">{aspectLocked ? 'Unlock' : 'Lock'}</span>
                  </button>
                  <div className="control-divider" />
                  <div className="section-heading"><div><h3>Quick sizes</h3><p>Choose a common dimension preset.</p></div></div>
                  <div className="preset-grid">
                    {PRESETS.map((preset) => (
                      <button key={preset.label} className={`preset-button ${targetWidth === (preset.width || sourceInfo.width) && targetHeight === (preset.height || sourceInfo.height) ? 'selected' : ''}`} onClick={() => setPreset(preset)}>
                        <span>{preset.label}</span><small>{preset.width ? `${preset.width} × ${preset.height}` : 'Original size'}</small>
                      </button>
                    ))}
                  </div>
                  <div className="control-divider" />
                  <div className="section-heading"><div><h3>Resize behaviour</h3><p>Choose how the image fills the new size.</p></div></div>
                  <div className="fit-options">
                    <button className={fitMode === 'contain' ? 'selected' : ''} onClick={() => { setFitMode('contain'); clearDownload(); }}><span className="fit-icon fit-contain"><i /></span><b>Fit</b><small>Show all</small></button>
                    <button className={fitMode === 'cover' ? 'selected' : ''} onClick={() => { setFitMode('cover'); clearDownload(); }}><span className="fit-icon fit-cover"><i /></span><b>Fill</b><small>Crop edges</small></button>
                    <button className={fitMode === 'stretch' ? 'selected' : ''} onClick={() => { setFitMode('stretch'); clearDownload(); }}><span className="fit-icon fit-stretch"><i /></span><b>Stretch</b><small>May distort</small></button>
                  </div>
                </div>
              )}

              {mode === 'compress' && (
                <div className="settings-content">
                  <div className="section-heading"><div><h3>Target file size</h3><p>Choose the maximum output size you need.</p></div><span className="mini-label">MAX</span></div>
                  <div className="target-size-card">
                    <div className="target-size-entry"><input type="number" min="1" max="50000" value={targetSizeKb} onChange={(event) => { setTargetSizeKb(Math.max(1, Math.min(50000, Number(event.target.value) || 1))); clearDownload(); }} /><span>KB</span></div>
                    <span className="target-size-caption">Your target · {formattedTargetSize}</span>
                  </div>
                  <div className="size-presets">
                    {[10, 50, 100, 200, 500, 1024].map((size) => <button key={size} className={targetSizeKb === size ? 'selected' : ''} onClick={() => { setTargetSizeKb(size); clearDownload(); }}>{size >= 1024 ? '1 MB' : `${size} KB`}</button>)}
                  </div>
                  <div className="control-divider" />
                  <div className="section-heading"><div><h3>Smart compression</h3><p>We search for the best quality that fits your limit.</p></div><Sparkles size={16} className="purple-icon" /></div>
                  <div className="info-card"><div className="info-icon"><Target size={16} /></div><div><strong>Automatic quality tuning</strong><p>PixelCraft tries multiple quality levels and keeps the highest one that fits your target.</p></div></div>
                  <label className="switch-row"><span><strong>Allow smaller dimensions</strong><small>Reduce width and height if needed to meet the size.</small></span><input type="checkbox" checked={allowDimensionReduction} onChange={(event) => { setAllowDimensionReduction(event.target.checked); clearDownload(); }} /><i /></label>
                  {outputFormat === 'image/png' && <div className="alert alert-warn"><ShieldCheck size={15} /> PNG is lossless, so its size may not shrink enough. WebP or JPEG gives the compressor more control.</div>}
                  <div className="small-note">A target is a maximum, not a guaranteed exact byte count. Very small targets can require lower quality or smaller dimensions.</div>
                </div>
              )}

              {mode === 'shape' && (
                <div className="settings-content">
                  <div className="section-heading"><div><h3>Custom selection</h3><p>Draw the area you want to keep or remove.</p></div><span className="mini-label">DRAW</span></div>
                  <div className="tool-grid">
                    <button className={shapeTool === 'freehand' ? 'selected' : ''} onClick={() => setShapeTool('freehand')}><Scissors size={17} /><span>Freehand</span><small>Draw any shape</small></button>
                    <button className={shapeTool === 'rectangle' ? 'selected' : ''} onClick={() => setShapeTool('rectangle')}><Crop size={17} /><span>Rectangle</span><small>Drag a box</small></button>
                    <button className={shapeTool === 'ellipse' ? 'selected' : ''} onClick={() => setShapeTool('ellipse')}><Circle size={17} /><span>Ellipse</span><small>Circle or oval</small></button>
                  </div>
                  <div className="control-divider" />
                  <div className="section-heading"><div><h3>Selection action</h3><p>Choose what happens outside your selection.</p></div></div>
                  <div className="action-options">
                    <button className={maskAction === 'keep' ? 'selected' : ''} onClick={() => { setMaskAction('keep'); clearDownload(); }}><span className="action-preview action-keep"><i /></span><span><b>Keep selected</b><small>Remove everything outside</small></span></button>
                    <button className={maskAction === 'remove' ? 'selected' : ''} onClick={() => { setMaskAction('remove'); clearDownload(); }}><span className="action-preview action-remove"><i /></span><span><b>Remove selected</b><small>Keep everything outside</small></span></button>
                  </div>
                  <div className="shape-tip"><MousePointer2 size={16} /><p><strong>How to draw</strong>Click and drag on the image. Freehand automatically closes your outline when you release.</p></div>
                  <button className="button button-quiet clear-selection" onClick={() => { setSelection(null); setDraftSelection(null); drawingRef.current = null; clearDownload(); }} disabled={!selection}><X size={15} /> Clear selection</button>
                  <div className="small-note">Transparent areas are preserved in PNG and WebP. JPEG fills transparent areas with white.</div>
                </div>
              )}

              <div className="export-settings">
                <div className="section-heading"><div><h3>Export format</h3><p>Choose your download type.</p></div></div>
                <div className="format-select-wrap"><select value={outputFormat} onChange={(event) => { setOutputFormat(event.target.value as OutputFormat); clearDownload(); }} aria-label="Export format"><option value="image/webp">WebP · smaller files</option><option value="image/jpeg">JPEG · photographs</option><option value="image/png">PNG · transparency</option></select><ChevronDown size={15} /></div>
                <button className="button button-primary export-button" onClick={() => void exportImage()} disabled={isExporting || isLoading}>
                  {isExporting ? <RefreshCw size={17} className="spin" /> : <ArrowDownToLine size={17} />}
                  {isExporting ? 'Processing image…' : 'Export image'}
                </button>
                {notice && <div className={`notice-line ${notice.includes('could not') ? 'notice-warn' : ''}`}><Check size={14} /> {notice}</div>}
                {error && <div className="alert alert-error compact-alert"><X size={15} /> {error}</div>}
                {exportInfo && downloadUrl && (
                  <div className="download-result">
                    <div className="download-result-top"><span className="success-icon"><Check size={15} /></span><div><strong>Export complete</strong><small>{formatBytes(exportInfo.size)} · {exportInfo.width} × {exportInfo.height}px</small></div></div>
                    <a className="button button-download" href={downloadUrl} download={exportInfo.name}><ArrowDownToLine size={16} /> Download {fileExtension(outputFormat).toUpperCase()}</a>
                    {mode === 'compress' && exportInfo.metTarget === false && <small className="download-warning">The result is larger than the target size.</small>}
                  </div>
                )}
              </div>
            </aside>
          </div>
        </section>
      )}

      <section className="how-section" id="how-it-works">
        <div className="how-heading"><div className="eyebrow eyebrow-dark">A BETTER WAY TO EDIT</div><h2>Three tools. One simple workflow.</h2><p>Everything you need to get an image ready for a website, form, profile, or project.</p></div>
        <div className="feature-grid">
          <article className="feature-card"><span className="feature-number">01</span><div className="feature-icon feature-purple"><Maximize2 size={19} /></div><h3>Resize precisely</h3><p>Enter exact width and height values, lock proportions, or start from a popular preset.</p></article>
          <article className="feature-card"><span className="feature-number">02</span><div className="feature-icon feature-blue"><Target size={19} /></div><h3>Compress smarter</h3><p>Set a KB or MB limit and let the editor tune quality to get as close as possible.</p></article>
          <article className="feature-card"><span className="feature-number">03</span><div className="feature-icon feature-orange"><Scissors size={19} /></div><h3>Shape your image</h3><p>Draw a freeform, rectangular, or elliptical selection and keep or remove that area.</p></article>
        </div>
      </section>

      <footer className="footer"><a className="brand footer-brand" href="#top"><span className="brand-mark"><WandSparkles size={16} /></span><span>pixelcraft<span className="brand-dot">.</span></span></a><span>Made for images that need to fit.</span><span className="footer-privacy"><ShieldCheck size={14} /> Your original file is never changed</span></footer>
    </main>
  );
}
