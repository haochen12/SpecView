import * as vscode from 'vscode';

export function getWebviewHtml(
  webview: vscode.Webview,
  extensionUri: vscode.Uri
): string {
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'dist', 'webview.js')
  );
  const nonce = getNonce();
  const cspSource = webview.cspSource;

  return /*html*/ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' 'wasm-unsafe-eval' https://cdn.jsdelivr.net https://registry.npmmirror.com; style-src 'unsafe-inline'; font-src data:; img-src data: blob: ${cspSource}; connect-src ${cspSource} https://cdn.jsdelivr.net https://registry.npmmirror.com data: blob:; worker-src blob:; child-src blob:;">
<title>SpecView</title>
</head>
<body>
<div class="toolbar">
  <span class="logo">SpecView</span>
  <div class="sep"></div>
  <button class="btn primary" id="btn-play" disabled>
    <span class="btn-icon" id="play-icon">&#9654;</span><span id="play-label">Play</span>
  </button>
  <button class="btn" id="btn-stop" disabled>
    <span class="btn-icon">&#9632;</span> Stop
  </button>
  <div class="sep"></div>
  <span class="time-display" id="time-display">0:00.000 / 0:00.000</span>
  <span id="selection-hint" hidden>Drag to preview · Shift+drag to zoom</span>
  <button class="btn" id="btn-selection" title="Clear selection (Esc)" hidden></button>
  <span class="spacer"></span>
  <div class="vol-group">
    <label>Vol</label>
    <input type="range" class="vol-slider" id="vol-slider" min="0" max="100" value="50">
  </div>
  <div class="sep"></div>
  <button class="btn" id="btn-zoom-in" disabled title="Zoom In (Shift+Up)">+</button>
  <button class="btn" id="btn-zoom-out" disabled title="Zoom Out (Shift+Down)">&#8211;</button>
  <button class="btn" id="btn-zoom-fit" disabled title="Fit All (Shift+Left)">Fit</button>
  <div class="sep"></div>
  <button class="btn" id="btn-analyze-all" disabled>Analyze All</button>
  <div class="sep"></div>
  <button class="btn active" id="btn-grouping" title="Toggle automatic diff grouping">Grouping: On</button>
  <div class="sep"></div>
  <label style="display:flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;white-space:nowrap" title="Show paired .json metadata to the right of each track">
    <input type="checkbox" id="chk-meta"> JSON
  </label>
  <div class="sep"></div>
  <label style="display:flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;white-space:nowrap">
    <input type="checkbox" id="chk-waveform"> Waveform
  </label>
  <div class="sep"></div>
  <button class="btn" id="btn-clear">Clear All</button>
</div>

<div class="frame-bar">
  <div class="frame-group">
    <label title="Frame length for playback, grid and snapping">Frame <input id="frame-ms" type="number" required min="0.1" step="any" aria-label="Frame length in milliseconds"> ms</label>
    <label><input id="frame-grid" type="checkbox"> Grid</label>
    <label title="Align dragged selections to whole frames"><input id="frame-snap" type="checkbox"> Snap</label>
    <div class="frame-nav">
      <button class="btn" id="frame-prev" title="Previous frame ([)" aria-label="Previous frame" disabled>‹</button>
      <button class="btn" id="frame-play" title="Preview current frame (F)" disabled>▶ Frame 0</button>
      <button class="btn" id="frame-next" title="Next frame (])" aria-label="Next frame" disabled>›</button>
    </div>
  </div>
  <form class="frame-group" id="stft-form">
    <strong>STFT</strong>
    <label title="STFT window and hover duration. Press Enter or Apply to update both.">Window <input id="window-ms" type="number" required min="1" max="200" step="any" aria-label="STFT window in milliseconds"> ms</label>
    <label>Hop <input id="hop-ms" type="number" required min="0.1" max="200" step="any" aria-label="STFT hop in milliseconds"> ms</label>
    <button class="btn" type="submit">Apply</button>
    <button class="btn" id="frame-reset" type="button" title="Reset frame and STFT settings">Reset</button>
  </form>
  <div class="frame-group">
    <label title="Hover over a spectrogram or waveform to inspect the applied Window duration"><input type="checkbox" id="show-spectrum" checked> Frame on hover</label>
    <label title="Turn off to inspect frames without playing audio"><input type="checkbox" id="play-on-step" checked> Play on step</label>
  </div>
</div>

<div id="drop-zone" class="empty">
  <div class="dz-icon">&#127925;</div>
  <div class="dz-text">Click to add audio files or archives</div>
  <div class="dz-sub">Supports MP3, WAV, OGG, FLAC, M4A &amp; .tar/.tar.gz archives &mdash; or right-click folders in Explorer</div>
</div>

<div id="tracks-container"></div>
<section id="frame-spectrum" role="tooltip" aria-label="Frame spectrogram" hidden>
  <header>
    <strong id="spectrum-time"></strong>
    <span id="spectrum-track"></span>
    <span id="spectrum-channel"></span>
  </header>
  <canvas id="spectrum-canvas" aria-label="Time within frame in milliseconds, frequency in Hz, color shows intensity"></canvas>
  <footer>
    <span id="spectrum-readout"></span>
    <span class="spectrum-key">Low <i></i> High</span>
  </footer>
</section>

<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

function getNonce(): string {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
