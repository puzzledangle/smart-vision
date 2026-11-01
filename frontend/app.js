/**
 * SMART VISION // Full-Stack Adaptive Perception Frontend Engine
 * Real-time WebSocket streaming, continuous video playback, 30 FPS webcam tracking,
 * and dynamic condition-aware HUD diagnostics.
 */

// UI Element Selectors
const $ = (id) => document.getElementById(id);

// App State
let ws = null;
let wsConnected = false;
let currentSource = 'video'; // 'video' | 'webcam' | 'image'
let adaptiveEnabled = true;
let isStreaming = false;
let awaitingResponse = false;
let cameraStream = null;
let currentFrameIndex = 0;
let loopVideo = true;
let selectedImageFile = null;

// Timing & FPS
let lastFrameTime = performance.now();
let fpsSmoothed = 0;

// Offscreen Processing Canvas
const offCanvas = $('offscreenCanvas');
const offCtx = offCanvas.getContext('2d', { willReadFrequently: true });

// Audio / Video Elements
const internalVideo = $('internalVideo');
const internalWebcam = $('internalWebcam');
const displayImage = $('displayImage');
const viewportPlaceholder = $('viewportPlaceholder');
const hudOverlay = $('hudOverlay');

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

      // If video is loaded and waiting, render initial freeze frame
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
    $('adaptiveToggleText').textContent = 'ENABLED';
    $('diagAdaptiveStatus').innerHTML = '<span style="color: var(--emerald);">Active & Gated</span>';
  } else {
    $('adaptiveToggleBtn').className = 'toggle-btn';
    $('adaptiveToggleText').textContent = 'DISABLED (RAW)';
    $('diagAdaptiveStatus').innerHTML = '<span style="color: var(--amber);">Disabled (Raw Baseline)</span>';
  }

  // If paused or idle, immediately refresh current frame to reflect toggle change
  if (!isStreaming) {
    if (currentSource === 'video' && internalVideo.readyState >= 2) {
      renderSingleFreezeFrame(internalVideo);
    }
  }
};

// Subtabs Switching (Right Deck)
document.querySelectorAll('.subtab-btn').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.subtab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));

    btn.classList.add('active');
    const targetId = btn.dataset.subtab.replace('tab', 'pane');
    const pane = $(targetId);
    if (pane) pane.classList.add('active');
  };
});

// Source Tabs Switching (Video vs Webcam vs Image)
$('tabVideo').onclick = () => switchSource('video');
$('tabWebcam').onclick = () => switchSource('webcam');
$('tabImage').onclick = () => switchSource('image');

function switchSource(source) {
  if (currentSource === source) return;

  // 1. Completely stop any ongoing stream from previous source
  stopAllStreaming();

  currentSource = source;
  $('tabVideo').className = source === 'video' ? 'tab-btn active' : 'tab-btn';
  $('tabWebcam').className = source === 'webcam' ? 'tab-btn active' : 'tab-btn';
  $('tabImage').className = source === 'image' ? 'tab-btn active' : 'tab-btn';

  $('videoDeck').style.display = source === 'video' ? 'flex' : 'none';
  $('webcamDeck').style.display = source === 'webcam' ? 'flex' : 'none';
  $('imageDeck').style.display = source === 'image' ? 'flex' : 'none';

  // 2. Reset Viewport and Panels to eliminate frozen old frames
  resetViewportAndPanels(source);

  // 3. Set up new source mode
  if (source === 'webcam') {
    $('globalModeHint').textContent = 'Source: Live Webcam Feed (30 FPS Target)';
  } else if (source === 'video') {
    $('globalModeHint').textContent = 'Source: Continuous Video Lab Player';
    // If a video was loaded, show its first frame cleanly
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
  isStreaming = false;
  awaitingResponse = false;

  // Pause video
  if (!internalVideo.paused) {
    internalVideo.pause();
  }
  $('playIcon').textContent = '▶';
  $('playText').textContent = 'Play Video';

  // Stop camera tracks
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
    internalWebcam.srcObject = null;
  }
  $('webcamBtnText').textContent = 'Start Live Camera';
}

function resetViewportAndPanels(targetSource) {
  // Clear displayed frame to prevent freezing old frames across tabs
  displayImage.src = '';
  displayImage.style.display = 'none';
  hudOverlay.style.display = 'none';
  viewportPlaceholder.style.display = 'flex';

  // Customize placeholder for the incoming mode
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

  // Reset telemetry readouts
  fpsSmoothed = 0;
  $('hudFps').textContent = 'FPS: 0.0';
  $('hudFps').className = 'hud-chip';
  $('hudLatency').textContent = 'LATENCY: 0 ms';
  $('hudFrame').textContent = 'FRAME: #0';
  $('hudObjects').textContent = 'OBJECTS: 0';
  $('hudTracked').textContent = 'TRACKED: 0 INSTANCES';
  $('countBadge').textContent = '0';

  // Reset condition badge
  $('hudConditionBadge').className = 'hud-condition-badge clean';
  $('hudConditionText').textContent = 'READY // IDLE';

  // Reset gauges
  $('valBrightness').textContent = '—';
  $('valSharpness').textContent = '—';
  $('fillBrightness').style.width = '0%';
  $('fillSharpness').style.width = '0%';
  $('diagTriggered').innerHTML = '<span style="color: var(--text-dim);">None</span>';
  $('diagConfShift').textContent = `${parseFloat($('sliderConf').value).toFixed(2)} → ${parseFloat($('sliderConf').value).toFixed(2)}`;
  $('diagAction').textContent = 'Standby';
  $('diagSpeed').textContent = '0 ms (~0 FPS)';

  // Reset detections and scene relationships
  $('classChipsContainer').innerHTML = '<span style="color: var(--text-dim); font-size: 0.8rem;">No objects detected in current view.</span>';
  $('trackedObjectsList').innerHTML = '<div style="color: var(--text-dim); font-size: 0.8rem; padding: 6px;">No active track instances.</div>';
  $('relationshipsList').innerHTML = '<div style="color: var(--text-dim); font-size: 0.8rem; padding: 6px;">No spatial relationships detected.</div>';

  // Reset server tracking state asynchronously
  fetch('/api/reset-tracking', { method: 'POST' }).catch(() => {});
}

// -------------------------------------------------------------
// Core Stream Processing & Results Handling
// -------------------------------------------------------------

function handleStreamResult(data) {
  if (!data || !data.image) return;

  // Render processed image
  displayImage.src = 'data:image/jpeg;base64,' + data.image;
  displayImage.style.display = 'block';
  viewportPlaceholder.style.display = 'none';
  hudOverlay.style.display = 'flex';

  // Update FPS & Timing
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

  // HUD elements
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

  // Adaptive condition badge on HUD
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

  // Update Gauges in Diagnostics Tab
  const bVal = ad.brightness !== null && ad.brightness !== undefined ? ad.brightness : 0;
  const sVal = ad.sharpness !== null && ad.sharpness !== undefined ? ad.sharpness : 0;

  $('valBrightness').textContent = bVal.toFixed(1);
  $('valSharpness').textContent = sVal.toFixed(1);

  // Percentage fills for gauges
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
    // Maintain max 640px width to keep CPU inference fast & roundtrip snappy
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
        conf: parseFloat($('sliderConf').value),
        iou: parseFloat($('sliderIou').value),
      })
    );
  }

  // Continue streaming loop
  if (isStreaming) {
    requestAnimationFrame(() => pumpNextFrame(sourceElement));
  }
}

// -------------------------------------------------------------
// Video Lab Player Controls
// -------------------------------------------------------------

// Populate sample videos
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
      else if (v.tag === 'Motion Blur') tagClass += ' motion-blur';
      else if (v.tag === 'Daylight') tagClass += ' daylight';

      card.innerHTML = `
        <span class="${tagClass}">${v.tag}</span>
        <div class="sample-title" title="${v.title}">${v.title}</div>
        <div class="sample-desc">${v.description}</div>
      `;

      card.onclick = () => {
        document.querySelectorAll('.sample-card').forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
        loadVideoSource(v.url);
      };

      container.appendChild(card);
    });

    if (videos.length > 0) {
      loadVideoSource(videos[0].url);
    }
  } catch (err) {
    console.error('[SmartVision] Failed to load sample videos:', err);
  }
}

function loadVideoSource(url) {
  stopAllStreaming();
  resetViewportAndPanels('video');

  internalVideo.src = url;
  internalVideo.load();
  $('btnPlayPause').disabled = false;
  $('playIcon').textContent = '▶';
  $('playText').textContent = 'Play Video';

  internalVideo.onloadeddata = () => {
    updateTimeline();
    // Render initial frame of this video immediately
    renderSingleFreezeFrame(internalVideo);
  };

  internalVideo.onseeked = () => {
    // Process single freeze frame upon seek
    renderSingleFreezeFrame(internalVideo);
  };
}

// File input custom video
$('videoFileInput').onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  loadVideoSource(url);
};

// Play / Pause Toggle
$('btnPlayPause').onclick = () => {
  if (internalVideo.paused) {
    internalVideo.play();
    isStreaming = true;
    $('playIcon').textContent = '⏸';
    $('playText').textContent = 'Pause Video';
    pumpNextFrame(internalVideo);
  } else {
    internalVideo.pause();
    isStreaming = false;
    $('playIcon').textContent = '▶';
    $('playText').textContent = 'Play Video';
  }
};

// Video Timeline Scrubbing
internalVideo.ontimeupdate = () => {
  updateTimeline();
};

internalVideo.onended = () => {
  if (loopVideo) {
    internalVideo.currentTime = 0;
    internalVideo.play();
  } else {
    isStreaming = false;
    $('playIcon').textContent = '▶';
    $('playText').textContent = 'Play Video';
  }
};

function updateTimeline() {
  const cur = internalVideo.currentTime || 0;
  const dur = internalVideo.duration || 1;
  $('videoTimeline').value = (cur / dur) * 100;
  $('timeReadout').textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
}

$('videoTimeline').oninput = (e) => {
  const dur = internalVideo.duration || 1;
  const targetTime = (parseFloat(e.target.value) / 100) * dur;
  internalVideo.currentTime = targetTime;
};

function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// Skip Buttons
$('btnRewind').onclick = () => {
  internalVideo.currentTime = Math.max(0, internalVideo.currentTime - 3);
};

$('btnForward').onclick = () => {
  internalVideo.currentTime = Math.min(internalVideo.duration, internalVideo.currentTime + 3);
};

// Playback Speed
$('speedSelect').onchange = (e) => {
  internalVideo.playbackRate = parseFloat(e.target.value);
};

// Loop Button
$('btnLoopToggle').onclick = () => {
  loopVideo = !loopVideo;
  $('btnLoopToggle').className = loopVideo ? 'secondary-btn active' : 'secondary-btn';
  $('btnLoopToggle').textContent = `🔁 Loop: ${loopVideo ? 'ON' : 'OFF'}`;
};

// Reset ByteTrack
$('btnResetTrack').onclick = async () => {
  await fetch('/api/reset-tracking', { method: 'POST' });
  $('btnResetTrack').textContent = '✓ Reset!';
  setTimeout(() => ($('btnResetTrack').textContent = '🔄 Reset IDs'), 1500);
};

$('btnWebcamResetTrack').onclick = $('btnResetTrack').onclick;

// -------------------------------------------------------------
// Live Webcam (30 FPS Stream)
// -------------------------------------------------------------

$('btnWebcamStart').onclick = async () => {
  if (isStreaming && cameraStream) {
    // User clicked Stop
    stopAllStreaming();
    resetViewportAndPanels('webcam');
    return;
  }

  try {
    $('webcamBtnText').textContent = 'Requesting Camera...';
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30 },
      },
      audio: false,
    });

    internalWebcam.srcObject = cameraStream;
    await internalWebcam.play();

    isStreaming = true;
    $('webcamBtnText').textContent = 'Stop Live Camera';
    $('globalModeHint').textContent = 'Streaming: Live Hardware Webcam (30 FPS)';

    pumpNextFrame(internalWebcam);
  } catch (err) {
    console.error('[SmartVision] Webcam error:', err);
    alert('Could not start camera: ' + err.message + '\nEnsure camera permissions are granted.');
    $('webcamBtnText').textContent = 'Start Live Camera';
    resetViewportAndPanels('webcam');
  }
};

// -------------------------------------------------------------
// Static Image Inspection
// -------------------------------------------------------------

$('imageFileInput').onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  selectedImageFile = file;
  $('btnRunImageDetect').disabled = false;

  // Render preview immediately
  const reader = new FileReader();
  reader.onload = (ev) => {
    displayImage.src = ev.target.result;
    displayImage.style.display = 'block';
    viewportPlaceholder.style.display = 'none';
  };
  reader.readAsDataURL(file);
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
        conf: parseFloat($('sliderConf').value),
        iou: parseFloat($('sliderIou').value),
      })
    );
  } else {
    // Fast HTTP POST fallback while WS is connecting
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
// Viewport Tools & Sliders
// -------------------------------------------------------------

// Snapshot Download
$('btnSnapshot').onclick = () => {
  if (!displayImage.src) return;
  const link = document.createElement('a');
  link.download = `smart_vision_snapshot_${Date.now()}.jpg`;
  link.href = displayImage.src;
  link.click();
};

// Fullscreen Viewport
$('btnFullscreen').onclick = () => {
  const container = $('viewportContainer');
  if (!document.fullscreenElement) {
    container.requestFullscreen().catch((err) => console.warn(err));
  } else {
    document.exitFullscreen().catch((err) => console.warn(err));
  }
};

// Slider Updates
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
  initWebSocket();
  loadSampleVideos();
});
