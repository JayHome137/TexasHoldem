import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQrCodeMatrix } from './qrCodeSvg';

test('encodeQrCodeMatrix produces ISO-sized matrix with 3 finder patterns and valid SVG path', () => {
  const url = 'http://192.168.1.24:3000/?handoff=0123456789abcdef0123456789abcdef';
  const qr = encodeQrCodeMatrix(url);

  // 66 bytes fits cleanly in Version 4 (33x33) or Version 5 (37x37)
  assert.ok([21, 25, 29, 33, 37, 41].includes(qr.size), `Unexpected QR size ${qr.size}`);
  assert.equal(qr.modules.length, qr.size);
  assert.equal(qr.modules[0].length, qr.size);

  // Verify top-left, top-right, and bottom-left 7x7 finder corners are dark & centers are dark
  const checkFinder = (top: number, left: number) => {
    assert.equal(qr.modules[top][left], true);
    assert.equal(qr.modules[top][left + 6], true);
    assert.equal(qr.modules[top + 6][left], true);
    assert.equal(qr.modules[top + 6][left + 6], true);
    assert.equal(qr.modules[top + 1][left + 1], false);
    assert.equal(qr.modules[top + 3][left + 3], true);
  };
  checkFinder(0, 0);
  checkFinder(0, qr.size - 7);
  checkFinder(qr.size - 7, 0);

  // Dark module at (size - 8, 8)
  assert.equal(qr.modules[qr.size - 8][8], true);
  assert.ok(qr.svgPath.startsWith('M') && qr.svgPath.includes('h1v1h-1z'));
});

test('encodeQrCodeMatrix throws clearly if payload exceeds max capacity', () => {
  assert.throws(() => encodeQrCodeMatrix('x'.repeat(200)), /too long/i);
});
