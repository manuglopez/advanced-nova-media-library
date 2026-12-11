import { canvasRGBA } from 'stackblur-canvas';

/* Fixed minimum strengths. The user cannot lower them: the aim is that a
 * hidden face can neither be recognised nor recovered. */
const BLUR_FLOOR = 12;
const BLUR_CAP = 180;
const BLUR_DOWNSCALE_SIDE = 12;
const PIXEL_FLOOR = 8;

const EXTENSIONS = {
  'image/jpeg': {preferred: 'jpg', accepted: ['jpg', 'jpeg']},
  'image/png': {preferred: 'png', accepted: ['png']},
  'image/webp': {preferred: 'webp', accepted: ['webp']},
  'image/gif': {preferred: 'gif', accepted: ['gif']},
};

/**
 * Cuts a shape to the bounds: integers, fully inside, size at least 1.
 */
export function clampShape(shape, bounds) {
  const maxW = Math.max(1, Math.round(bounds.width));
  const maxH = Math.max(1, Math.round(bounds.height));

  const x0 = Math.round(shape.x);
  const y0 = Math.round(shape.y);
  const x1 = x0 + Math.max(1, Math.round(shape.w));
  const y1 = y0 + Math.max(1, Math.round(shape.h));

  let left = Math.min(Math.max(x0, 0), maxW - 1);
  let top = Math.min(Math.max(y0, 0), maxH - 1);
  let right = Math.min(Math.max(x1, left + 1), maxW);
  let bottom = Math.min(Math.max(y1, top + 1), maxH);

  return {x: left, y: top, w: right - left, h: bottom - top};
}

/** Stackblur radius: max(12, shorter side / 6), capped at 180. */
export function blurRadius(w, h) {
  return Math.min(BLUR_CAP, Math.max(BLUR_FLOOR, Math.round(Math.min(w, h) / 6)));
}

/** Pixelate block size in px: max(8, shorter side / 14). */
export function pixelBlock(w, h) {
  return Math.max(PIXEL_FLOOR, Math.round(Math.min(w, h) / 14));
}

/**
 * True when saving would produce the same picture that was loaded: no
 * rotation, no zone, and the crop still equals the initial (full image) crop.
 */
export function isUntouched({coordinates, rotation, zone, defaultCoordinates}) {
  if (zone) {
    return false;
  }
  if ((rotation % 360) !== 0) {
    return false;
  }
  if (!coordinates || !defaultCoordinates) {
    return false;
  }

  return ['left', 'top', 'width', 'height'].every(
    (key) => Math.abs(coordinates[key] - defaultCoordinates[key]) <= 1,
  );
}

/**
 * Gives the saved file an extension that matches its real mime type
 * (originals may be stored as `.bin`). Unknown mimes leave the name alone.
 */
export function fileNameForMime(fileName, mime) {
  const wanted = EXTENSIONS[mime];
  if (!wanted) {
    return fileName;
  }

  const dot = fileName.lastIndexOf('.');
  const hasExtension = dot > 0;
  const extension = hasExtension ? fileName.slice(dot + 1).toLowerCase() : '';
  if (wanted.accepted.includes(extension)) {
    return fileName;
  }

  const stem = hasExtension && extension.length <= 5 ? fileName.slice(0, dot) : fileName;

  return `${stem}.${wanted.preferred}`;
}

function newCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  return canvas;
}

function hiddenRegion(source, w, h, effect) {
  const out = newCanvas(w, h);
  const ctx = out.getContext('2d');
  const shorter = Math.min(w, h);

  if (effect === 'pixelate') {
    const block = pixelBlock(w, h);
    const small = newCanvas(Math.max(1, Math.ceil(w / block)), Math.max(1, Math.ceil(h / block)));
    const smallCtx = small.getContext('2d');
    smallCtx.imageSmoothingEnabled = true;
    smallCtx.imageSmoothingQuality = 'high';
    smallCtx.drawImage(source, 0, 0, small.width, small.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, small.width, small.height, 0, 0, w, h);
    /* Soften the block edges: still a clear mosaic, not hard-edged. Colours are
     * kept (no greyscale, no filter). */
    canvasRGBA(out, 0, 0, w, h, Math.max(2, Math.round(block / 3)));

    return out;
  }

  /* Blur: shrink hard first (nothing but colour blobs survives), grow back,
   * then stack blur on top. */
  const factor = Math.min(1, BLUR_DOWNSCALE_SIDE / shorter);
  const small = newCanvas(Math.max(1, Math.ceil(w * factor)), Math.max(1, Math.ceil(h * factor)));
  const smallCtx = small.getContext('2d');
  smallCtx.imageSmoothingEnabled = true;
  smallCtx.imageSmoothingQuality = 'high';
  smallCtx.drawImage(source, 0, 0, small.width, small.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, small.width, small.height, 0, 0, w, h);
  canvasRGBA(out, 0, 0, w, h, blurRadius(w, h));

  return out;
}

/**
 * Hides a region of the canvas in place. `shape` is `{x, y, w, h, kind}` in
 * canvas pixels, `kind` is `rect` or `ellipse` (inscribed in the box).
 */
export function applyRegionEffect(canvas, shape, effect) {
  const box = clampShape(shape, {width: canvas.width, height: canvas.height});
  const ctx = canvas.getContext('2d');

  const region = newCanvas(box.w, box.h);
  region.getContext('2d').drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  const hidden = hiddenRegion(region, box.w, box.h, effect);

  ctx.save();
  ctx.beginPath();
  if (shape.kind === 'ellipse') {
    ctx.ellipse(box.x + box.w / 2, box.y + box.h / 2, box.w / 2, box.h / 2, 0, 0, Math.PI * 2);
  } else {
    ctx.rect(box.x, box.y, box.w, box.h);
  }
  ctx.clip();
  ctx.drawImage(hidden, box.x, box.y);
  ctx.restore();
}
