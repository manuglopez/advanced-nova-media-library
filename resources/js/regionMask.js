import { canvasRGBA } from 'stackblur-canvas';

/* Fixed minimum strengths. The user cannot lower them: the aim is that a
 * hidden face can neither be recognised nor recovered. */
const BLUR_FLOOR = 12;
const BLUR_CAP = 180;
const BLUR_DOWNSCALE_SIDE = 12;
const PIXEL_FLOOR = 10;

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

/** Pixelate block size in px: max(10, shorter side / 10). */
export function pixelBlock(w, h) {
  return Math.max(PIXEL_FLOOR, Math.round(Math.min(w, h) / 10));
}

/** Soften radius applied to a pixelated region: max(3, round(block / 2)). */
export function softenRadius(block) {
  return Math.max(3, Math.round(block / 2));
}

/**
 * Effect strengths for a zone of `w` x `h` full-size pixels, optionally scaled
 * for a reduced preview (`scale` = preview px per full-size px). The numbers
 * always come from the FULL-SIZE zone, so the preview shows the same effect
 * as the saved file, just drawn smaller.
 */
export function effectStrength(w, h, scale = 1) {
  const fit = (value, floor) => Math.max(floor, Math.round(value * scale));
  const block = pixelBlock(w, h);

  return {
    blurRadius: fit(blurRadius(w, h), 1),
    blurSide: fit(BLUR_DOWNSCALE_SIDE, 1),
    block: fit(block, 1),
    soften: scale === 1 ? softenRadius(block) : fit(softenRadius(block), 1),
  };
}

/**
 * Largest crop box that starts the editor on "the whole image", respecting a
 * forced / bounded aspect ratio and the stencil size restrictions.
 */
export function wholeImage({imageSize, aspectRatio, sizeRestrictions}) {
  let width = imageSize.width;
  let height = imageSize.height;

  const min = aspectRatio && aspectRatio.minimum ? aspectRatio.minimum : 0;
  const max = aspectRatio && aspectRatio.maximum ? aspectRatio.maximum : Infinity;
  const ratio = width / height;
  if (ratio > max) {
    width = height * max;
  } else if (ratio < min) {
    height = width / min;
  }

  const r = sizeRestrictions || {};
  const maxWidth = r.maxWidth > 0 ? r.maxWidth : Infinity;
  const maxHeight = r.maxHeight > 0 ? r.maxHeight : Infinity;
  const shrink = Math.min(1, maxWidth / width, maxHeight / height);
  width *= shrink;
  height *= shrink;

  const grow = Math.max(1, (r.minWidth || 0) / width, (r.minHeight || 0) / height);
  if (grow > 1) {
    const fit = Math.min(grow, imageSize.width / width, imageSize.height / height);
    width *= fit;
    height *= fit;
  }

  return {width, height};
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

function hiddenRegion(source, w, h, effect, strength) {
  const out = newCanvas(w, h);
  const ctx = out.getContext('2d');
  const shorter = Math.min(w, h);

  if (effect === 'pixelate') {
    const block = strength.block;
    const small = newCanvas(Math.max(1, Math.ceil(w / block)), Math.max(1, Math.ceil(h / block)));
    const smallCtx = small.getContext('2d');
    smallCtx.imageSmoothingEnabled = true;
    smallCtx.imageSmoothingQuality = 'high';
    smallCtx.drawImage(source, 0, 0, small.width, small.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, small.width, small.height, 0, 0, w, h);
    /* Soften the block edges: still a clear mosaic, not hard-edged. Colours are
     * kept (no greyscale, no filter). */
    canvasRGBA(out, 0, 0, w, h, strength.soften);

    return out;
  }

  /* Blur: shrink hard first (nothing but colour blobs survives), grow back,
   * then stack blur on top. */
  const factor = Math.min(1, strength.blurSide / shorter);
  const small = newCanvas(Math.max(1, Math.ceil(w * factor)), Math.max(1, Math.ceil(h * factor)));
  const smallCtx = small.getContext('2d');
  smallCtx.imageSmoothingEnabled = true;
  smallCtx.imageSmoothingQuality = 'high';
  smallCtx.drawImage(source, 0, 0, small.width, small.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, small.width, small.height, 0, 0, w, h);
  canvasRGBA(out, 0, 0, w, h, strength.blurRadius);

  return out;
}

/**
 * Hides a region of the canvas in place. `shape` is `{x, y, w, h, kind}` in
 * canvas pixels, `kind` is `rect` or `ellipse` (inscribed in the box).
 *
 * `options` is for reduced previews: `strengthFrom: {w, h}` is the full-size
 * zone the strength is computed from, `scale` the preview px per full-size px.
 * Only the zone box is copied, never the whole canvas.
 */
export function applyRegionEffect(canvas, shape, effect, options = {}) {
  const box = clampShape(shape, {width: canvas.width, height: canvas.height});
  const ctx = canvas.getContext('2d');
  const from = options.strengthFrom || box;
  const strength = effectStrength(from.w, from.h, options.scale || 1);

  const region = newCanvas(box.w, box.h);
  region.getContext('2d').drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  const hidden = hiddenRegion(region, box.w, box.h, effect, strength);

  ctx.save();
  ctx.beginPath();
  if (shape.kind === 'ellipse') {
    ctx.ellipse(box.x + box.w / 2, box.y + box.h / 2, box.w / 2, box.h / 2, 0, 0, Math.PI * 2);
  } else {
    ctx.rect(box.x, box.y, box.w, box.h);
  }
  ctx.clip();
  /* Clear first: drawing over the original would let transparent pixels of
   * the hidden region show the face underneath (PNG/WebP with alpha). */
  ctx.clearRect(box.x, box.y, box.w, box.h);
  ctx.drawImage(hidden, box.x, box.y);
  ctx.restore();
}
