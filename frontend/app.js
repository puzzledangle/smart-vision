/**
 * SMART VISION PRO // Full-Stack Adaptive Perception Frontend Engine
 * Real-time WebSocket streaming, continuous video playback, 30 FPS webcam tracking,
 * dynamic condition-aware HUD diagnostics, live Chart.js charts, dual split-view,
 * and SQLite session analytics reporting.
 */

// UI Element Selectors
const $ = (id) => document.getElementById(id);

// App State
let ws = null;
let wsConnected = false;
let currentSource = 'video'; // 'video' | 'webcam' | 'image'
let adaptiveEnabled = true;
let splitViewEnabled = false;
let isStreaming = false;
let awaitingResponse = false;
let cameraStream = null;
let currentFrameIndex = 0;
let loopVideo = true;
let selectedImageFile = null;

// Session Tracking State
let currentSessionId = null;

// Timing & FPS
let lastFrameTime = performance.now();
let fpsSmoothed = 0;

// Chart.js Instances
let fpsLatencyChart = null;
let qualityTelemetryChart = null;
const MAX_CHART_POINTS = 30;

// Offscreen Processing Canvas
const offCanvas = $('offscreenCanvas');
const offCtx = offCanvas.getContext('2d', { willReadFrequently: true });

// Audio / Video Elements
const internalVideo = $('internalVideo');
const internalWebcam = $('internalWebcam');
const displayImage = $('displayImage');
const viewportPlaceholder = $('viewportPlaceholder');
const hudOverlay = $('hudOverlay');

// Initialize Charts
function initCharts() {
  if (typeof Chart === 'undefined') return;

  const chartDefaultOpts = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    plugins: {
      legend: {
        labels: { color: '#9ca3af', font: { size: 10, family: 'Inter' } }
      }
    },
    scales: {
      x: {
        display: false,
        grid: { color: 'rgba(255, 255, 255, 0.05)' }
      },
      y: {
        ticks: { color: '#6b7280', font: { size: 9, family: 'JetBrains Mono' } },
        grid: { color: 'rgba(255, 255, 255, 0.05)' }
      }
    }
  };

  const ctxFps = $('fpsLatencyChart')?.getContext('2d');
  if (ctxFps) {
    fpsLatencyChart = new Chart(ctxFps, {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          {
            label: 'FPS',
            data: [],
            borderColor: '#10b981',
            backgroundColor: 'rgba(16, 185, 129, 0.1)',
            borderWidth: 2,
            tension: 0.3,
            fill: true,
            yAxisID: 'y'
          },
          {
            label: 'Latency (ms)',
            data: [],
            borderColor: '#06b6d4',
            backgroundColor: 'transparent',
            borderWidth: 1.5,
            borderDash: [4, 4],
            tension: 0.2,
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        ...chartDefaultOpts,
        scales: {
          x: chartDefaultOpts.scales.x,
          y: {
            position: 'left',
            min: 0,
            ticks: { color: '#10b981', font: { size: 9, family: 'JetBrains Mono' } },
            grid: { color: 'rgba(255, 255, 255, 0.05)' }
          },
          y1: {
            position: 'right',
            min: 0,
            grid: { display: false },
            ticks: { color: '#06b6d4', font: { size: 9, family: 'JetBrains Mono' } }
          }
        }
      }
    });
  }

  const ctxQuality = $('qualityTelemetryChart')?.getContext('2d');
  if (ctxQuality) {
    qualityTelemetryChart = new Chart(ctxQuality, {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          {
            label: 'Brightness (μ_g)',
            data: [],
            borderColor: '#f59e0b',
            backgroundColor: 'rgba(245, 158, 11, 0.1)',
            borderWidth: 2,
            tension: 0.3,
            fill: true,
            yAxisID: 'y'
          },
          {
            label: 'Sharpness (σ_L²)',
            data: [],
            borderColor: '#8b5cf6',
            backgroundColor: 'transparent',
            borderWidth: 2,
            tension: 0.3,
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        ...chartDefaultOpts,
        scales: {
          x: chartDefaultOpts.scales.x,
          y: {
            position: 'left',
            min: 0,
            max: 255,
            ticks: { color: '#f59e0b', font: { size: 9, family: 'JetBrains Mono' } },
            grid: { color: 'rgba(255, 255, 255, 0.05)' }
          },
          y1: {
            position: 'right',
            min: 0,
            grid: { display: false },
            ticks: { color: '#8b5cf6', font: { size: 9, family: 'JetBrains Mono' } }
          }
        }
      }
    });
  }
}

function updateCharts(fps, latency, brightness, sharpness) {
  const timestamp = new Date().toLocaleTimeString();

  if (fpsLatencyChart) {
    const ds = fpsLatencyChart.data;
    ds.labels.push(timestamp);
    ds.datasets[0].data.push(fps);
    ds.datasets[1].data.push(latency);
    if (ds.labels.length > MAX_CHART_POINTS) {
      ds.labels.shift();
      ds.datasets[0].data.shift();
      ds.datasets[1].data.shift();
    }
    fpsLatencyChart.update('none');
    $('chartSpeedSubtitle').textContent = `Now: ${fps} FPS | ${latency} ms`;
  }

  if (qualityTelemetryChart) {
    const ds = qualityTelemetryChart.data;
    ds.labels.push(timestamp);
    ds.datasets[0].data.push(brightness);
    ds.datasets[1].data.push(sharpness);
    if (ds.labels.length > MAX_CHART_POINTS) {
      ds.labels.shift();
      ds.datasets[0].data.shift();
      ds.datasets[1].data.shift();
    }
    qualityTelemetryChart.update('none');
    $('chartQualitySubtitle').textContent = `μ_g: ${brightness} | σ_L²: ${sharpness}`;
  }
}

// Session Lifecycle
async function startSession(sourceName = "") {
  currentSessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const badge = $('globalSessionBadge');
  badge.className = 'session-badge recording';
  badge.textContent = `REC: ${currentSessionId.substring(0, 15)}...`;

  try {
    await fetch('/api/analytics/session/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: currentSessionId,
        source_type: currentSource,
        source_name: sourceName || (currentSource === 'video' ? (internalVideo.dataset.title || 'Video') : 'Live Webcam'),
      }),
    });
  } catch (e) {
    console.warn('[SmartVision] Failed to initialize analytics session:', e);
  }
}

async function stopSession() {
  if (!currentSessionId) return;
  const sid = currentSessionId;
  currentSessionId = null;

  const badge = $('globalSessionBadge');
  badge.className = 'session-badge idle';
  badge.textContent = 'Session: Idle';

  try {
    await fetch(`/api/analytics/session/${sid}/stop`, { method: 'POST' });
    loadSessionsList();
  } catch (e) {
    console.warn('[SmartVision] Failed to stop session:', e);
  }
}

// Initialize WebSocket connection
function initWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws/stream`;

  $('connStatus').textContent = 'Connecting WS...';
  $('connDot').className = 'status-dot';

  try {
    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      wsConnected = true;
      $('connStatus').textContent = 'WebSocket Active';
      $('connDot').className = 'status-dot online';
      console.log('[SmartVision] WebSocket connected successfully');

      if (currentSource === 'video' && internalVideo.readyState >= 2 && !isStreaming) {
        renderSingleFreezeFrame(internalVideo);
      }
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        handleStreamResult(data);
      } catch (err) {
        console.error('[SmartVision] Message parse error:', err);
      } finally {
        awaitingResponse = false;
      }
    };

    ws.onerror = (err) => {
      console.warn('[SmartVision] WebSocket error:', err);
    };

    ws.onclose = () => {
      wsConnected = false;
      $('connStatus').textContent = 'WS Reconnecting...';
      $('connDot').className = 'status-dot busy';
      setTimeout(initWebSocket, 2000);
    };
  } catch (e) {
    console.error('[SmartVision] Failed to initialize WebSocket:', e);
    setTimeout(initWebSocket, 2500);
  }
}

// Global Adaptive Mode Switch
$('adaptiveToggleBtn').onclick = () => {
  adaptiveEnabled = !adaptiveEnabled;
  if (adaptiveEnabled) {
    $('adaptiveToggleBtn').className = 'toggle-btn active';
    $('adaptiveToggleText').textContent = 'ON';
    $('diagAdaptiveStatus').innerHTML = '<span style="color: var(--emerald);">Active & Gated</span>';
  } else {
    $('adaptiveToggleBtn').className = 'toggle-btn';
    $('adaptiveToggleText').textContent = 'OFF (RAW)';
    $('diagAdaptiveStatus').innerHTML = '<span style="color: var(--amber);">Disabled (Raw Baseline)</span>';
  }

  if (!isStreaming) {
    if (currentSource === 'video' && internalVideo.readyState >= 2) {
      renderSingleFreezeFrame(internalVideo);
    }
  }
};

// Dual Split-View Toggle
function toggleSplitView() {
  splitViewEnabled = !splitViewEnabled;
  const btnHeader = $('splitViewToggleBtn');
  const txtHeader = $('splitViewToggleText');
  const btnHud = $('btnDualViewHud');

  if (splitViewEnabled) {
    btnHeader.className = 'toggle-btn active';
    txtHeader.textContent = 'ON (SIDE-BY-SIDE)';
    btnHud.style.borderColor = 'var(--cyan)';
    btnHud.style.color = 'var(--cyan)';
  } else {
    btnHeader.className = 'toggle-btn';
    txtHeader.textContent = 'OFF';
    btnHud.style.borderColor = '';
    btnHud.style.color = '';
  }

  if (!isStreaming && currentSource === 'video' && internalVideo.readyState >= 2) {
    renderSingleFreezeFrame(internalVideo);
  }
}

$('splitViewToggleBtn').onclick = toggleSplitView;
$('btnDualViewHud').onclick = toggleSplitView;

// Subtabs Switching (Right Deck)
function activateSubtab(tabKey) {
  document.querySelectorAll('.subtab-btn').forEach((b) => b.classList.remove('active'));
  document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
  const btn = document.querySelector(`.subtab-btn[data-subtab="${tabKey}"]`);
  if (btn) btn.classList.add('active');
  const paneId = tabKey.replace('tab', 'pane');
  const pane = $(paneId);
  if (pane) pane.classList.add('active');
  if (tabKey === 'tabHistory') loadSessionsList();
}

document.querySelectorAll('.subtab-btn').forEach((btn) => {
  btn.onclick = () => activateSubtab(btn.dataset.subtab);
});

// Source Tabs Switching (Video vs Webcam vs Image)
$('tabVideo').onclick = () => switchSource('video');
$('tabWebcam').onclick = () => switchSource('webcam');
$('tabImage').onclick = () => switchSource('image');

function switchSource(source) {
  if (currentSource === source) return;

  stopAllStreaming();

  currentSource = source;
  $('tabVideo').className = source === 'video' ? 'tab-btn active' : 'tab-btn';
  $('tabWebcam').className = source === 'webcam' ? 'tab-btn active' : 'tab-btn';
  $('tabImage').className = source === 'image' ? 'tab-btn active' : 'tab-btn';

  $('videoDeck').style.display = source === 'video' ? 'flex' : 'none';
  $('webcamDeck').style.display = source === 'webcam' ? 'flex' : 'none';
  $('imageDeck').style.display = source === 'image' ? 'flex' : 'none';

  resetViewportAndPanels(source);

  if (source === 'webcam') {
    $('globalModeHint').textContent = 'Source: Live Webcam Feed (30 FPS Target)';
  } else if (source === 'video') {
    $('globalModeHint').textContent = 'Source: Continuous Video Lab Player';
    if (internalVideo.src) {
      if (internalVideo.readyState >= 2) {
        renderSingleFreezeFrame(internalVideo);
      } else {
        internalVideo.currentTime = 0.05;
      }
    }
  } else {
    $('globalModeHint').textContent = 'Source: Static Image Freeze-Frame Inspector';
    if (selectedImageFile) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        displayImage.src = ev.target.result;
        displayImage.style.display = 'block';
        viewportPlaceholder.style.display = 'none';
      };
      reader.readAsDataURL(selectedImageFile);
    }
  }
}

function stopAllStreaming() {
  if (isStreaming) {
    stopSession();
  }

  isStreaming = false;
  awaitingResponse = false;

  if (!internalVideo.paused) {
    internalVideo.pause();
  }
  $('playIcon').textContent = '▶';
  $('playText').textContent = 'Play Video';

  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
    internalWebcam.srcObject = null;
  }
  $('webcamBtnText').textContent = 'Start Live Camera';
}

function resetViewportAndPanels(targetSource) {
  displayImage.src = '';
  displayImage.style.display = 'none';
  hudOverlay.style.display = 'none';
  viewportPlaceholder.style.display = 'flex';

  if (targetSource === 'webcam') {
    $('placeholderIcon').textContent = '📷';
    $('placeholderTitle').textContent = 'Live Webcam Ready';
    $('placeholderSubtitle').textContent = 'Click "Start Live Camera" below to stream at 30 FPS.';
  } else if (targetSource === 'image') {
    $('placeholderIcon').textContent = '🖼️';
    $('placeholderTitle').textContent = 'Image Inspector Ready';
    $('placeholderSubtitle').textContent = 'Choose an image file below to run high-precision analysis.';
  } else {
    $('placeholderIcon').textContent = '🎬';
    $('placeholderTitle').textContent = 'Video Lab Ready';
    $('placeholderSubtitle').textContent = 'Select a benchmark video below, upload your own, or press Play Video!';
  }

  fpsSmoothed = 0;
  $('hudFps').textContent = 'FPS: 0.0';
  $('hudFps').className = 'hud-chip';
  $('hudLatency').textContent = 'LATENCY: 0 ms';
  $('hudFrame').textContent = 'FRAME: #0';
  $('hudObjects').textContent = 'OBJECTS: 0';
  $('hudTracked').textContent = 'TRACKED: 0 INSTANCES';
  $('countBadge').textContent = '0';

  $('hudConditionBadge').className = 'hud-condition-badge clean';
  $('hudConditionText').textContent = 'READY // IDLE';

  $('valBrightness').textContent = '—';
  $('valSharpness').textContent = '—';
  $('fillBrightness').style.width = '0%';
  $('fillSharpness').style.width = '0%';
  $('diagTriggered').innerHTML = '<span style="color: var(--text-dim);">None</span>';
  $('diagConfShift').textContent = `${parseFloat($('sliderConf').value).toFixed(2)} → ${parseFloat($('sliderConf').value).toFixed(2)}`;
  $('diagAction').textContent = 'Standby';
  $('diagSpeed').textContent = '0 ms (~0 FPS)';

  // Keep prior detection and scene relationship cards visible if available, or show ready prompt
  if (!$('classChipsContainer').children.length || $('classChipsContainer').textContent.includes('No objects')) {
    $('classChipsContainer').innerHTML = '<span style="color: var(--text-dim); font-size: 0.8rem;">Select or play a stream to view objects.</span>';
  }

  fetch('/api/reset-tracking', { method: 'POST' }).catch(() => {});
}

// -------------------------------------------------------------
// Core Stream Processing & Results Handling
// -------------------------------------------------------------

function handleStreamResult(data) {
  if (!data || !data.image) return;

  displayImage.src = 'data:image/jpeg;base64,' + data.image;
  displayImage.style.display = 'block';
  viewportPlaceholder.style.display = 'none';
  hudOverlay.style.display = 'flex';

  const now = performance.now();
  const delta = (now - lastFrameTime) / 1000;
  lastFrameTime = now;
  if (delta > 0) {
    const instantFps = 1 / delta;
    fpsSmoothed = fpsSmoothed === 0 ? instantFps : fpsSmoothed * 0.8 + instantFps * 0.2;
  }

  const m = data.metrics || {};
  const fpsDisplay = Math.round(fpsSmoothed || m.fps || 0);
  const latencyDisplay = m.latency_ms || 0;

  const hudFps = $('hudFps');
  hudFps.textContent = `FPS: ${fpsDisplay}`;
  hudFps.className =
    fpsDisplay >= 20
      ? 'hud-chip highlight-green'
      : fpsDisplay >= 10
      ? 'hud-chip highlight-amber'
      : 'hud-chip';

  $('hudLatency').textContent = `LATENCY: ${latencyDisplay} ms`;
  $('hudFrame').textContent = `FRAME: #${m.frame_index || currentFrameIndex}`;
  $('hudObjects').textContent = `OBJECTS: ${m.object_count || 0}`;
  $('hudTracked').textContent = `TRACKED: ${m.tracked_count || 0} INSTANCES`;
  $('countBadge').textContent = m.object_count || 0;

  const ad = data.adaptive || {};
  const condBadge = $('hudConditionBadge');
  const condText = $('hudConditionText');

  if (!ad.mode) {
    condBadge.className = 'hud-condition-badge';
    condText.textContent = 'RAW BASELINE // NO-OP';
  } else if (ad.was_enhanced) {
    condBadge.className = 'hud-condition-badge enhanced';
    condText.textContent = `ADAPTIVE // ${ad.triggered.join(' + ').toUpperCase()}`;
  } else {
    condBadge.className = 'hud-condition-badge clean';
    condText.textContent = 'HEALTHY // PASSTHROUGH';
  }

  const bVal = ad.brightness !== null && ad.brightness !== undefined ? ad.brightness : 0;
  const sVal = ad.sharpness !== null && ad.sharpness !== undefined ? ad.sharpness : 0;

  $('valBrightness').textContent = bVal.toFixed(1);
  $('valSharpness').textContent = sVal.toFixed(1);

  const bPct = Math.min(100, Math.max(0, (bVal / 255) * 100));
  const sPct = Math.min(100, Math.max(0, (sVal / 400) * 100));
  $('fillBrightness').style.width = `${bPct}%`;
  $('fillSharpness').style.width = `${sPct}%`;

  $('diagTriggered').innerHTML =
    ad.triggered && ad.triggered.length
      ? `<b style="color: var(--amber);">${ad.triggered.join(' + ')}</b>`
      : '<span style="color: var(--emerald);">None (Clean Frame)</span>';

  $('diagConfShift').textContent = `${(parseFloat($('sliderConf').value)).toFixed(2)} → ${(ad.conf_used || 0.25).toFixed(2)}`;
  $('diagAction').textContent = ad.summary || 'None';
  $('diagSpeed').textContent = `${latencyDisplay} ms (~${fpsDisplay} FPS)`;

  // Update Live Charts
  updateCharts(fpsDisplay, latencyDisplay, bVal, sVal);

  // Update Detections Tab
  const meta = data.metadata || {};
  const counts = meta.counts || {};
  const classContainer = $('classChipsContainer');

  if (Object.keys(counts).length === 0) {
    classContainer.innerHTML = '<span style="color: var(--text-dim); font-size: 0.8rem;">No objects detected in current frame.</span>';
  } else {
    classContainer.innerHTML = Object.entries(counts)
      .map(([cls, cnt]) => `<div class="object-chip"><span>${cls}</span><b>${cnt}</b></div>`)
      .join('');
  }

  // Tracked Objects List
  const dets = data.detections || [];
  const trackedList = $('trackedObjectsList');
  if (dets.length === 0) {
    trackedList.innerHTML = '<div style="color: var(--text-dim); font-size: 0.8rem; padding: 6px;">No active track instances.</div>';
  } else {
    trackedList.innerHTML = dets
      .map((d) => {
        const tid = d.track_id !== null ? `#${d.track_id}` : 'None';
        return `
          <div class="tracked-item">
            <div>
              <span class="tracked-id">${tid}</span>
              <span style="font-weight: 600; margin-left: 6px;">${d.class_name}</span>
            </div>
            <div style="font-family: var(--font-mono); color: var(--emerald);">
              ${(d.confidence * 100).toFixed(0)}%
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Update Scene Graph Relationships
  const rels = data.relationships || [];
  const relList = $('relationshipsList');
  if (rels.length === 0) {
    relList.innerHTML = '<div style="color: var(--text-dim); font-size: 0.8rem; padding: 6px;">No spatial relationships detected.</div>';
  } else {
    relList.innerHTML = rels
      .slice(0, 16)
      .map((r) => {
        return `
          <div class="relation-card">
            <span style="color: #ffffff; font-weight: 600;">${r.subject}</span>
            <b>${r.relation.replace('_', ' ')}</b>
            <span style="color: #ffffff; font-weight: 600;">${r.object}</span>
          </div>
        `;
      })
      .join('');
  }
}

// -------------------------------------------------------------
// Continuous Frame Pipeline Loop (Pumps frames over WebSocket)
// -------------------------------------------------------------

async function pumpNextFrame(sourceElement) {
  if (!isStreaming) return;

  const w = sourceElement.videoWidth || sourceElement.naturalWidth || sourceElement.width;
  const h = sourceElement.videoHeight || sourceElement.naturalHeight || sourceElement.height;

  if (!w || !h || sourceElement.paused || sourceElement.ended) {
    if (isStreaming && !sourceElement.ended) {
      requestAnimationFrame(() => pumpNextFrame(sourceElement));
    }
    return;
  }

  if (!awaitingResponse && wsConnected && ws.readyState === WebSocket.OPEN) {
    const targetW = 640;
    const targetH = Math.round((targetW * h) / w);

    offCanvas.width = targetW;
    offCanvas.height = targetH;
    offCtx.drawImage(sourceElement, 0, 0, targetW, targetH);

    const dataUrl = offCanvas.toDataURL('image/jpeg', 0.75);
    awaitingResponse = true;
    currentFrameIndex++;

    ws.send(
      JSON.stringify({
        type: 'frame',
        image: dataUrl,
        tracking: true,
        adaptive: adaptiveEnabled,
        split_view: splitViewEnabled,
        session_id: currentSessionId,
        conf: parseFloat($('sliderConf').value),
        iou: parseFloat($('sliderIou').value),
      })
    );
  }

  if (isStreaming) {
    requestAnimationFrame(() => pumpNextFrame(sourceElement));
  }
}

// -------------------------------------------------------------
// Video Lab Player Controls
// -------------------------------------------------------------

async function loadSampleVideos() {
  try {
    const res = await fetch('/api/sample-videos');
    if (!res.ok) return;
    const videos = await res.json();
    const container = $('sampleVideosContainer');
    container.innerHTML = '';

    videos.forEach((v, idx) => {
      const card = document.createElement('div');
      card.className = `sample-card ${idx === 0 ? 'active' : ''}`;

      let tagClass = 'sample-tag';
      if (v.tag === 'Low-Light') tagClass += ' low-light';
      else if (v.tag === 'Motion Blur') tagClass += ' blur';
      else if (v.tag === 'Daylight') tagClass += ' daylight';

      card.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
          <div class="sample-title">${v.title}</div>
          <span class="${tagClass}">${v.tag}</span>
        </div>
        <div class="sample-desc">${v.description}</div>
        <div class="sample-meta">${v.filename} (${v.size_mb} MB)</div>
      `;

      card.onclick = () => {
        document.querySelectorAll('.sample-card').forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
        loadVideoSource(v.url, v.title);
      };

      container.appendChild(card);
    });

    if (videos.length > 0) {
      loadVideoSource(videos[0].url, videos[0].title);
    }
  } catch (err) {
    console.error('[SmartVision] Failed to load sample videos catalog:', err);
  }
}

function loadVideoSource(url, title = "") {
  stopAllStreaming();
  internalVideo.dataset.title = title;
  internalVideo.src = url;
  internalVideo.load();

  internalVideo.onloadedmetadata = () => {
    $('videoTimeline').max = internalVideo.duration;
    updateTimeReadout();
    internalVideo.currentTime = 0.05;
  };

  internalVideo.onseeked = () => {
    if (!isStreaming) {
      renderSingleFreezeFrame(internalVideo);
    }
  };
}

$('btnPlayPause').onclick = () => {
  if (internalVideo.paused) {
    startSession(internalVideo.dataset.title || 'Video Lab');
    internalVideo.play();
    isStreaming = true;
    $('playIcon').textContent = '⏸';
    $('playText').textContent = 'Pause Video';
    activateSubtab('tabCharts'); // Show live charts immediately on play
    pumpNextFrame(internalVideo);
  } else {
    stopSession();
    internalVideo.pause();
    isStreaming = false;
    $('playIcon').textContent = '▶';
    $('playText').textContent = 'Play Video';
  }
};

internalVideo.ontimeupdate = () => {
  $('videoTimeline').value = internalVideo.currentTime;
  updateTimeReadout();
};

internalVideo.onended = () => {
  if (loopVideo) {
    internalVideo.currentTime = 0;
    internalVideo.play();
  } else {
    stopSession();
    isStreaming = false;
    $('playIcon').textContent = '▶';
    $('playText').textContent = 'Play Video';
  }
};

$('videoTimeline').oninput = (e) => {
  internalVideo.currentTime = e.target.value;
  updateTimeReadout();
};

function updateTimeReadout() {
  const cur = formatTime(internalVideo.currentTime || 0);
  const dur = formatTime(internalVideo.duration || 0);
  $('timeReadout').textContent = `${cur} / ${dur}`;
}

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
}

$('btnRewind').onclick = () => {
  internalVideo.currentTime = Math.max(0, internalVideo.currentTime - 3);
};

$('btnForward').onclick = () => {
  internalVideo.currentTime = Math.min(internalVideo.duration, internalVideo.currentTime + 3);
};

$('btnResetTrack').onclick = () => {
  fetch('/api/reset-tracking', { method: 'POST' }).catch(() => {});
};

$('speedSelect').onchange = (e) => {
  internalVideo.playbackRate = parseFloat(e.target.value);
};

$('btnLoopToggle').onclick = () => {
  loopVideo = !loopVideo;
  $('btnLoopToggle').className = loopVideo ? 'secondary-btn active' : 'secondary-btn';
  $('btnLoopToggle').textContent = loopVideo ? '🔁 Loop: ON' : '🔁 Loop: OFF';
};

$('videoFileInput').onchange = (e) => {
  const file = e.target.files[0];
  if (file) {
    const url = URL.createObjectURL(file);
    document.querySelectorAll('.sample-card').forEach((c) => c.classList.remove('active'));
    loadVideoSource(url, file.name);
  }
};

// -------------------------------------------------------------
// Live Webcam Controls
// -------------------------------------------------------------

$('btnWebcamStart').onclick = async () => {
  if (isStreaming) {
    stopSession();
    stopAllStreaming();
    return;
  }

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
      audio: false,
    });
    internalWebcam.srcObject = cameraStream;
    await internalWebcam.play();

    startSession('Live Webcam (30 FPS)');
    isStreaming = true;
    $('webcamBtnText').textContent = 'Stop Live Camera';
    activateSubtab('tabCharts'); // Auto-show charts on webcam start
    pumpNextFrame(internalWebcam);
  } catch (err) {
    alert('Failed to access webcam: ' + err.message);
  }
};

$('btnWebcamResetTrack').onclick = () => {
  fetch('/api/reset-tracking', { method: 'POST' }).catch(() => {});
};

// -------------------------------------------------------------
// Static Image Controls
// -------------------------------------------------------------

$('imageFileInput').onchange = (e) => {
  selectedImageFile = e.target.files[0];
  if (selectedImageFile) {
    $('btnRunImageDetect').disabled = false;
    const reader = new FileReader();
    reader.onload = (ev) => {
      displayImage.src = ev.target.result;
      displayImage.style.display = 'block';
      viewportPlaceholder.style.display = 'none';
    };
    reader.readAsDataURL(selectedImageFile);
  }
};

$('btnRunImageDetect').onclick = async () => {
  if (!selectedImageFile) return;
  $('btnRunImageDetect').textContent = 'Analyzing...';

  const form = new FormData();
  form.append('file', selectedImageFile);

  const conf = $('sliderConf').value;
  const iou = $('sliderIou').value;

  try {
    const res = await fetch(`/api/detect?adaptive=${adaptiveEnabled}&conf=${conf}&iou=${iou}`, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    handleStreamResult(data);
    // Auto-switch to detections tab after image analysis completes
    activateSubtab('tabDetections');
  } catch (err) {
    alert('Detection error: ' + err.message);
  } finally {
    $('btnRunImageDetect').textContent = '🔍 Analyze Frame';
  }
};

function renderSingleFreezeFrame(sourceElement) {
  const w = sourceElement.videoWidth || sourceElement.width;
  const h = sourceElement.videoHeight || sourceElement.height;
  if (!w || !h) return;

  offCanvas.width = 640;
  offCanvas.height = Math.round((640 * h) / w);
  offCtx.drawImage(sourceElement, 0, 0, offCanvas.width, offCanvas.height);

  const dataUrl = offCanvas.toDataURL('image/jpeg', 0.85);

  if (wsConnected && ws.readyState === WebSocket.OPEN) {
    ws.send(
      JSON.stringify({
        type: 'frame',
        image: dataUrl,
        tracking: true,
        adaptive: adaptiveEnabled,
        split_view: splitViewEnabled,
        session_id: currentSessionId,
        conf: parseFloat($('sliderConf').value),
        iou: parseFloat($('sliderIou').value),
      })
    );
  } else {
    offCanvas.toBlob(async (blob) => {
      if (!blob) return;
      const form = new FormData();
      form.append('file', blob, 'freeze.jpg');
      try {
        const res = await fetch(
          `/api/track?adaptive=${adaptiveEnabled}&conf=${$('sliderConf').value}&iou=${$('sliderIou').value}`,
          {
            method: 'POST',
            body: form,
          }
        );
        if (res.ok) {
          const data = await res.json();
          handleStreamResult(data);
        }
      } catch (err) {
        console.warn('[SmartVision] HTTP fallback error:', err);
      }
    }, 'image/jpeg', 0.85);
  }
}

// -------------------------------------------------------------
// Interactive VQA (Visual Question Answering)
// -------------------------------------------------------------

$('btnAskVQA').onclick = () => submitVQAQuestion($('vqaInput').value);
$('vqaInput').onkeydown = (e) => {
  if (e.key === 'Enter') submitVQAQuestion($('vqaInput').value);
};

document.querySelectorAll('.preset-chip').forEach((chip) => {
  chip.onclick = () => {
    $('vqaInput').value = chip.textContent;
    submitVQAQuestion(chip.textContent);
  };
});

async function submitVQAQuestion(q) {
  const question = q.trim();
  if (!question) return;

  $('vqaAnswerSource').textContent = 'THINKING...';
  $('vqaAnswerRoute').textContent = 'ROUTING';
  $('vqaAnswerText').textContent = 'Evaluating question against scene representations...';

  try {
    const res = await fetch('/api/question', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.detail || `Server error ${res.status}`);
    }

    const data = await res.json();
    $('vqaAnswerSource').textContent = (data.source || 'ANSWER').toUpperCase();
    $('vqaAnswerRoute').textContent = `ROUTE: ${data.route || 'STRUCTURED'}`;
    $('vqaAnswerText').innerHTML = `<b>${data.answer}</b>`;
  } catch (err) {
    $('vqaAnswerSource').textContent = 'ERROR';
    $('vqaAnswerText').textContent = err.message;
  }
}

// -------------------------------------------------------------
// Session History & Reporting (SQLite Backend)
// -------------------------------------------------------------

async function loadSessionsList() {
  const container = $('sessionsList');
  container.innerHTML = '<div style="color: var(--text-dim); font-size: 0.8rem; padding: 10px; text-align: center;">Loading session records...</div>';

  try {
    const res = await fetch('/api/analytics/sessions');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const sessions = await res.json();

    if (!sessions || sessions.length === 0) {
      container.innerHTML = `
        <div style="color: var(--text-dim); font-size: 0.8rem; padding: 15px; text-align: center;">
          No sessions recorded yet. Stream video or webcam to automatically generate analytics records!
        </div>
      `;
      return;
    }

    container.innerHTML = sessions.map((s) => {
      const dateStr = new Date(s.created_at * 1000).toLocaleString();
      const classesList = s.unique_classes && s.unique_classes.length ? s.unique_classes.join(', ') : 'None';
      return `
        <div class="session-card">
          <div class="session-card-header">
            <span class="session-id">${s.id}</span>
            <span class="session-date">${dateStr}</span>
          </div>
          <div style="font-weight: 600; font-size: 0.82rem; color: #fff;">
            ${s.source_name || s.source_type} (${s.source_type.toUpperCase()})
          </div>
          <div class="session-meta-row">
            <span class="session-meta-chip">Frames: <b>${s.total_frames}</b></span>
            <span class="session-meta-chip">Avg FPS: <b>${s.avg_fps}</b></span>
            <span class="session-meta-chip">Avg Latency: <b>${s.avg_latency_ms} ms</b></span>
            <span class="session-meta-chip">Enhanced: <b>${s.enhanced_frames}</b></span>
            <span class="session-meta-chip">Tracked IDs: <b>${s.unique_track_ids}</b></span>
          </div>
          <div style="font-size: 0.72rem; color: var(--text-muted);">
            Classes: <span style="color: var(--cyan);">${classesList}</span>
          </div>
          <div class="session-card-actions">
            <a href="/api/analytics/session/${s.id}/export-csv" class="btn-export" download>
              ⬇️ Export CSV Report
            </a>
          </div>
        </div>
      `;
    }).join('');
  } catch (e) {
    container.innerHTML = `<div style="color: var(--rose); font-size: 0.8rem; padding: 10px;">Failed to load sessions: ${e.message}</div>`;
  }
}

$('btnRefreshSessions').onclick = loadSessionsList;

// -------------------------------------------------------------
// Viewport Tools & Sliders
// -------------------------------------------------------------

$('btnSnapshot').onclick = () => {
  if (!displayImage.src) return;
  const link = document.createElement('a');
  link.download = `smart_vision_snapshot_${Date.now()}.jpg`;
  link.href = displayImage.src;
  link.click();
};

$('btnFullscreen').onclick = () => {
  const container = $('viewportContainer');
  if (!document.fullscreenElement) {
    container.requestFullscreen().catch((err) => console.warn(err));
  } else {
    document.exitFullscreen().catch((err) => console.warn(err));
  }
};

$('sliderConf').oninput = (e) => {
  $('valSliderConf').textContent = parseFloat(e.target.value).toFixed(2);
};

$('sliderIou').oninput = (e) => {
  $('valSliderIou').textContent = parseFloat(e.target.value).toFixed(2);
};

$('btnResetSliders').onclick = () => {
  $('sliderConf').value = 0.25;
  $('valSliderConf').textContent = '0.25';
  $('sliderIou').value = 0.45;
  $('valSliderIou').textContent = '0.45';
};

// Initialize on Load
window.addEventListener('DOMContentLoaded', () => {
  initCharts();
  initWebSocket();
  loadSampleVideos();
  loadSessionsList();
});
