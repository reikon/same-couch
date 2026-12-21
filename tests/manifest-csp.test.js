import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const EXT_DIR = path.resolve('extension');
const MAX_VIDEO_BYTES = 1_572_864; // 1.5 MB

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(EXT_DIR, file), 'utf8'));
}

describe('manifest.json', () => {
  const EXPECTED_MATCHES = [
    'https://app.plex.tv/*',
    'https://*.plex.direct/*',
    'http://localhost:32400/*',
    'http://127.0.0.1:32400/*',
    'https://www.netflix.com/*',
  ];

  it('is valid MV3 with minimal permissions, toolbar action, Plex & Netflix matches, and MAIN bridge', () => {
    const manifest = readJson('manifest.json');
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ['storage']);
    assert.equal(manifest.host_permissions, undefined);

    assert.ok(manifest.action?.default_title, 'Expected toolbar action title');
    assert.equal(manifest.background?.service_worker, 'background.js');
    assert.ok(fs.existsSync(path.join(EXT_DIR, 'background.js')), 'Missing background.js');

    assert.equal(manifest.content_scripts.length, 2);
    assert.deepEqual(manifest.content_scripts[0].matches, EXPECTED_MATCHES);
    assert.deepEqual(manifest.content_scripts[1].matches, ['https://www.netflix.com/*']);
    assert.deepEqual(manifest.content_scripts[1].js, ['netflix-bridge.js']);
    assert.equal(manifest.content_scripts[1].world, 'MAIN');
    assert.ok(fs.existsSync(path.join(EXT_DIR, 'netflix-bridge.js')), 'Missing netflix-bridge.js');

    for (const file of [
      ...manifest.content_scripts[0].js,
      ...manifest.content_scripts[0].css,
      ...Object.values(manifest.icons),
    ]) {
      assert.ok(fs.existsSync(path.join(EXT_DIR, file)), `Missing manifest file: ${file}`);
    }

    assert.ok(Array.isArray(manifest.web_accessible_resources));
    for (const entry of manifest.web_accessible_resources) {
      assert.deepEqual(entry.matches, EXPECTED_MATCHES);
      for (const resource of entry.resources) {
        assert.ok(fs.existsSync(path.join(EXT_DIR, resource)), `Missing WAR resource: ${resource}`);
      }
    }
  });
});

describe('HTML CSP compliance', () => {
  const htmlFiles = fs.readdirSync(EXT_DIR).filter((f) => f.endsWith('.html'));

  it('has sidebar.html and permissions.html', () => {
    assert.ok(htmlFiles.includes('sidebar.html'));
    assert.ok(htmlFiles.includes('permissions.html'));
  });

  for (const file of htmlFiles) {
    it(`${file} has zero inline scripts, zero inline event handlers, and zero remote URLs`, () => {
      const html = fs.readFileSync(path.join(EXT_DIR, file), 'utf8');

      // Every <script> tag must have a src attribute and empty body.
      const scriptMatches = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
      assert.ok(scriptMatches.length > 0, `${file} should load at least one external script`);
      for (const [, attrs, body] of scriptMatches) {
        assert.match(attrs, /\bsrc\s*=\s*["'][^"']+["']/i, `Inline script without src in ${file}`);
        assert.equal(body.trim(), '', `Inline script body found in ${file}`);
      }

      // No inline event handler attributes (onclick=, onchange=, etc.).
      assert.doesNotMatch(html, /\s+on[a-z]+\s*=/i, `Inline event handler attribute in ${file}`);

      // No remote http(s) URLs in src or href.
      assert.doesNotMatch(html, /\b(?:src|href)\s*=\s*["']https?:\/\//i, `Remote URL in ${file}`);
    });
  }
});

describe('vendored dependencies & media budget', () => {
  it('ships locally vendored peerjs.min.js', () => {
    const stat = fs.statSync(path.join(EXT_DIR, 'vendor/peerjs.min.js'));
    assert.ok(stat.size > 10_000, 'peerjs.min.js looks unexpectedly small');
  });

  it('keeps sakura-loop.mp4 under 1.5 MB and includes poster & icons', () => {
    const videoStat = fs.statSync(path.join(EXT_DIR, 'assets/sakura-loop.mp4'));
    assert.ok(videoStat.size > 0 && videoStat.size < MAX_VIDEO_BYTES, `sakura-loop.mp4 is ${videoStat.size} bytes`);
    assert.ok(fs.statSync(path.join(EXT_DIR, 'assets/sakura-poster.jpg')).size > 0);
    for (const icon of ['icon-16.png', 'icon-48.png', 'icon-128.png']) {
      assert.ok(fs.statSync(path.join(EXT_DIR, 'icons', icon)).size > 0);
    }
  });
});
