import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampShape,
  blurRadius,
  pixelBlock,
  isUntouched,
  fileNameForMime,
} from '../../resources/js/regionMask.js';

test('clampShape cuts a shape that sticks out on the left', () => {
  assert.deepEqual(
    clampShape({x: -50, y: 10, w: 100, h: 100}, {width: 500, height: 400}),
    {x: 0, y: 10, w: 50, h: 100},
  );
});

test('clampShape cuts a shape that sticks out on the right and bottom', () => {
  assert.deepEqual(
    clampShape({x: 450, y: 350, w: 100, h: 100}, {width: 500, height: 400}),
    {x: 450, y: 350, w: 50, h: 50},
  );
});

test('clampShape rounds to integers and never returns a size below 1', () => {
  const out = clampShape({x: 10.6, y: 3.2, w: 0.2, h: 20.7}, {width: 500, height: 400});
  assert.deepEqual(out, {x: 11, y: 3, w: 1, h: 21});
});

test('clampShape keeps a fully outside shape inside the bounds with size 1', () => {
  const out = clampShape({x: 900, y: -80, w: 40, h: 40}, {width: 500, height: 400});
  assert.ok(out.x >= 0 && out.x + out.w <= 500);
  assert.ok(out.y >= 0 && out.y + out.h <= 400);
  assert.ok(out.w >= 1 && out.h >= 1);
});

test('blurRadius has a fixed floor, scales with the shorter side and is capped', () => {
  assert.equal(blurRadius(5, 5), 12);
  assert.equal(blurRadius(600, 1200), 100);
  assert.equal(blurRadius(3000, 3000), 180);
});

test('pixelBlock has a fixed floor and scales with the shorter side', () => {
  assert.equal(pixelBlock(5, 5), 12);
  assert.equal(pixelBlock(400, 300), 30);
});

const full = {left: 0, top: 0, width: 800, height: 600};
const base = () => ({
  coordinates: {...full},
  imageSize: {width: 800, height: 600},
  rotation: 0,
  zone: null,
  defaultCoordinates: {...full},
});

test('isUntouched is true for default coordinates, rotation 0 and no zone', () => {
  assert.equal(isUntouched(base()), true);
});

test('isUntouched is false after a rotation', () => {
  assert.equal(isUntouched({...base(), rotation: 90}), false);
  assert.equal(isUntouched({...base(), rotation: -90}), false);
  assert.equal(isUntouched({...base(), rotation: 360}), true);
});

test('isUntouched is false with a zone', () => {
  assert.equal(isUntouched({...base(), zone: {x: 1, y: 1, w: 10, h: 10, kind: 'rect'}}), false);
});

test('isUntouched is false when the crop moved 10 px', () => {
  assert.equal(isUntouched({...base(), coordinates: {...full, left: 10}}), false);
  assert.equal(isUntouched({...base(), coordinates: {...full, width: 790}}), false);
});

test('isUntouched tolerates a 1 px difference', () => {
  assert.equal(isUntouched({...base(), coordinates: {left: 1, top: 0, width: 799, height: 600}}), true);
});

test('isUntouched detects an aspect-constrained full crop as untouched', () => {
  const def = {left: 100, top: 0, width: 600, height: 600};
  assert.equal(
    isUntouched({...base(), coordinates: {...def}, defaultCoordinates: def}),
    true,
  );
});

test('fileNameForMime fixes .bin, missing and mismatched extensions only', () => {
  assert.equal(fileNameForMime('abc.bin', 'image/jpeg'), 'abc.jpg');
  assert.equal(fileNameForMime('a.jpeg', 'image/jpeg'), 'a.jpeg');
  assert.equal(fileNameForMime('a.png', 'image/png'), 'a.png');
  assert.equal(fileNameForMime('x', 'image/webp'), 'x.webp');
  assert.equal(fileNameForMime('a.png', 'image/jpeg'), 'a.jpg');
  assert.equal(fileNameForMime('a.b.bin', 'image/gif'), 'a.b.gif');
  assert.equal(fileNameForMime('a.bin', 'application/octet-stream'), 'a.bin');
});
