const state = {
  ws: null,
  connected: false,
  sessions: [],
  activeSessionId: '',
  activeTab: 'timeline',
  timelineFilter: 'all',
  timelineSearch: '',
  networkSearch: '',
  networkMethod: 'ALL',
  selectedNetworkId: null,
  networkSubtab: 'overview',
  inspectorSearch: '',
  inspectMode: false,
  selectedInspectorNodeId: null,
  storageSearch: '',
  selectedStorageKey: null,
  creatingStorageKey: false,
  selectedStateId: null,
  bySession: new Map(),
};

function ensureSessionBucket(sessionId) {
  if (!state.bySession.has(sessionId)) {
    state.bySession.set(sessionId, {
      events: [],
      requests: new Map(),
      requestOrder: [],
      inspectorTree: null,
      inspectorNodeCount: 0,
      selectedNode: null,
      storageEntries: [],
      storageAdapter: 'Storage',
      stateSnapshots: [],
      benchmarks: [],
      fpsSamples: [],
      commands: [],
      commandOutput: null,
    });
  }
  return state.bySession.get(sessionId);
}

function activeBucket() {
  return state.activeSessionId ? ensureSessionBucket(state.activeSessionId) : null;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTime(ts) {
  const date = new Date(ts);
  return date.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function prettyJson(value) {
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function sendAction(action) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN || !state.activeSessionId) {
    return;
  }
  state.ws.send(
    JSON.stringify({
      kind: 'action',
      targetSessionId: state.activeSessionId,
      action,
    }),
  );
}

function ingestEnvelope(envelope) {
  const bucket = ensureSessionBucket(envelope.sessionId);
  bucket.events.push(envelope);
  if (bucket.events.length > 1000) {
    bucket.events.shift();
  }

  switch (envelope.type) {
    case 'network': {
      const p = envelope.payload;
      const existing = bucket.requests.get(p.requestId);
      if (!existing) {
        bucket.requestOrder.unshift(p.requestId);
      }
      bucket.requests.set(p.requestId, {
        ...(existing ?? {}),
        ...p,
        timestamp: envelope.timestamp,
      });
      break;
    }
    case 'inspector': {
      const p = envelope.payload;
      if (p.kind === 'tree') {
        bucket.inspectorTree = p.tree ?? null;
        bucket.inspectorNodeCount = p.nodeCount ?? 0;
      } else if (p.kind === 'selected') {
        bucket.selectedNode = p.selectedNode ?? null;
        state.selectedInspectorNodeId = p.selectedNodeId ?? null;
      } else if (p.kind === 'inspectModeChanged') {
        state.inspectMode = Boolean(p.inspectMode);
      }
      break;
    }
    case 'storage': {
      const p = envelope.payload;
      bucket.storageAdapter = p.adapterName || bucket.storageAdapter;
      if (Array.isArray(p.entries)) {
        bucket.storageEntries = p.entries;
      }
      break;
    }
    case 'state': {
      bucket.stateSnapshots.unshift({
        id: envelope.id,
        timestamp: envelope.timestamp,
        ...envelope.payload,
      });
      if (bucket.stateSnapshots.length > 100) bucket.stateSnapshots.pop();
      break;
    }
    case 'benchmark': {
      bucket.benchmarks.unshift({
        id: envelope.id,
        timestamp: envelope.timestamp,
        ...envelope.payload,
      });
      if (bucket.benchmarks.length > 50) bucket.benchmarks.pop();
      break;
    }
    case 'performance': {
      bucket.fpsSamples.push({
        timestamp: envelope.timestamp,
        ...envelope.payload,
      });
      if (bucket.fpsSamples.length > 60) bucket.fpsSamples.shift();
      break;
    }
    case 'command': {
      const p = envelope.payload;
      if (p.kind === 'registry' && Array.isArray(p.commands)) {
        bucket.commands = p.commands;
      } else if (p.kind === 'result') {
        bucket.commandOutput = p;
      }
      break;
    }
    default:
      break;
  }
}

function updateConnectionUi() {
  const dot = document.getElementById('hubStatusDot');
  const text = document.getElementById('hubStatusText');
  dot.classList.remove('connected', 'disconnected');
  if (state.connected) {
    dot.classList.add('connected');
    text.textContent = 'Hub Connected';
  } else {
    dot.classList.add('disconnected');
    text.textContent = 'Reconnecting…';
  }
}

function updateSessionSelect() {
  const select = document.getElementById('sessionSelect');
  if (state.sessions.length === 0) {
    select.innerHTML = '<option value="">Waiting for React Native app…</option>';
    select.disabled = true;
    state.activeSessionId = '';
    return;
  }

  select.disabled = false;
  if (!state.activeSessionId || !state.sessions.some((s) => s.sessionId === state.activeSessionId)) {
    state.activeSessionId = state.sessions[0].sessionId;
  }

  select.innerHTML = state.sessions
    .map((s) => {
      const label = `${s.appName} (${s.platform}${s.platformVersion ? ` ${s.platformVersion}` : ''})`;
      const selected = s.sessionId === state.activeSessionId ? 'selected' : '';
      return `<option value="${escapeHtml(s.sessionId)}" ${selected}>${escapeHtml(label)}</option>`;
    })
    .join('');
}

function updateCounters() {
  const bucket = activeBucket();
  document.getElementById('countTimeline').textContent = bucket ? String(bucket.events.length) : '0';
  document.getElementById('countNetwork').textContent = bucket ? String(bucket.requestOrder.length) : '0';
  document.getElementById('countInspector').textContent = bucket ? String(bucket.inspectorNodeCount) : '0';
  document.getElementById('countStorage').textContent = bucket ? String(bucket.storageEntries.length) : '0';
  document.getElementById('countState').textContent = bucket ? String(bucket.stateSnapshots.length) : '0';
  document.getElementById('countCommands').textContent = bucket ? String(bucket.commands.length) : '0';

  const latestFps = bucket?.fpsSamples[bucket.fpsSamples.length - 1];
  const fpsEl = document.getElementById('fpsValue');
  fpsEl.textContent = latestFps ? `${latestFps.fps}` : '--';
}

function describeTimelineEvent(ev) {
  const p = ev.payload ?? {};
  switch (ev.type) {
    case 'log':
      return {
        badgeClass: p.level === 'error' ? 'badge-error' : p.level === 'warn' ? 'badge-warn' : 'badge-log',
        badgeText: p.level || 'log',
        summary: p.message || '',
      };
    case 'network':
      return {
        badgeClass: p.phase === 'error' ? 'badge-error' : 'badge-network',
        badgeText: p.method || 'NET',
        summary: `${p.url || ''} ${p.status ? `→ ${p.status}` : `(${p.phase})`} ${p.durationMs ? `${p.durationMs}ms` : ''}`,
      };
    case 'state':
      return {
        badgeClass: 'badge-state',
        badgeText: 'state',
        summary: `${p.storeName}${p.actionName ? ` • ${p.actionName}` : ''}`,
      };
    case 'error':
      return {
        badgeClass: 'badge-error',
        badgeText: p.isFatal ? 'fatal' : 'error',
        summary: `${p.name || 'Error'}: ${p.message || ''}`,
      };
    case 'benchmark':
      return {
        badgeClass: 'badge-benchmark',
        badgeText: 'bench',
        summary: `${p.name} (${p.totalMs}ms)`,
      };
    default:
      return {
        badgeClass: 'badge-custom',
        badgeText: ev.type,
        summary: p.name || prettyJson(p).slice(0, 120),
      };
  }
}

function renderTimeline() {
  const container = document.getElementById('timelineList');
  const bucket = activeBucket();
  if (!bucket || bucket.events.length === 0) {
    container.innerHTML = '<div class="empty-state">No events received yet.</div>';
    return;
  }

  const query = state.timelineSearch.trim().toLowerCase();
  const filtered = bucket.events
    .filter((ev) => ev.type !== 'performance')
    .filter((ev) => state.timelineFilter === 'all' || ev.type === state.timelineFilter)
    .filter((ev) => {
      if (!query) return true;
      return JSON.stringify(ev.payload).toLowerCase().includes(query);
    })
    .slice()
    .reverse();

  if (filtered.length === 0) {
    container.innerHTML = '<div class="empty-state">No matching timeline events.</div>';
    return;
  }

  container.innerHTML = filtered
    .map((ev) => {
      const desc = describeTimelineEvent(ev);
      return `
        <details class="timeline-item">
          <summary class="timeline-row">
            <span class="time-text">${formatTime(ev.timestamp)}</span>
            <span class="badge ${desc.badgeClass}">${escapeHtml(desc.badgeText)}</span>
            <span class="timeline-summary mono">${escapeHtml(desc.summary)}</span>
          </summary>
          <div class="timeline-details">
            <pre class="code-block">${escapeHtml(prettyJson(ev.payload))}</pre>
          </div>
        </details>
      `;
    })
    .join('');
}

function buildCurlFromRequest(req) {
  const lines = [`curl -X ${req.method} '${req.url}'`];
  if (req.headers) {
    for (const [k, v] of Object.entries(req.headers)) {
      lines.push(`  -H '${k}: ${v}'`);
    }
  }
  if (req.requestBody !== undefined) {
    const raw = typeof req.requestBody === 'string' ? req.requestBody : JSON.stringify(req.requestBody);
    lines.push(`  --data-raw '${raw}'`);
  }
  return lines.join(' \\\n');
}

function renderNetwork() {
  const tbody = document.getElementById('networkTableBody');
  const detailPane = document.getElementById('networkDetailPane');
  const bucket = activeBucket();

  if (!bucket || bucket.requestOrder.length === 0) {
    tbody.innerHTML = '';
    detailPane.innerHTML = '<div class="empty-state">No network requests captured yet.</div>';
    return;
  }

  const query = state.networkSearch.trim().toLowerCase();
  const requests = bucket.requestOrder
    .map((id) => bucket.requests.get(id))
    .filter(Boolean)
    .filter((req) => {
      if (state.networkMethod === 'ERR') {
        return req.phase === 'error' || (req.status && req.status >= 400);
      }
      if (state.networkMethod !== 'ALL') {
        return req.method === state.networkMethod;
      }
      return true;
    })
    .filter((req) => {
      if (!query) return true;
      return (
        req.url.toLowerCase().includes(query) ||
        req.method.toLowerCase().includes(query) ||
        String(req.status ?? '').includes(query) ||
        (req.graphqlOperation ?? '').toLowerCase().includes(query)
      );
    });

  tbody.innerHTML = requests
    .map((req) => {
      const selected = req.requestId === state.selectedNetworkId ? 'selected' : '';
      let statusHtml = '<span class="muted">pending</span>';
      if (req.phase === 'error') {
        statusHtml = '<span class="status-err">ERR</span>';
      } else if (req.status !== undefined) {
        const cls = req.status >= 400 ? 'status-err' : req.status >= 300 ? 'status-warn' : 'status-ok';
        statusHtml = `<span class="${cls}">${req.status}</span>`;
      }
      const displayUrl = req.graphqlOperation ? `[GQL ${req.graphqlOperation}] ${req.url}` : req.url;
      const sizeStr = req.responseSizeBytes !== undefined ? `${req.responseSizeBytes} B` : '-';
      const timeStr = req.durationMs !== undefined ? `${req.durationMs} ms` : '…';

      return `
        <tr data-request-id="${escapeHtml(req.requestId)}" class="${selected}">
          <td><span class="badge badge-log">${escapeHtml(req.method)}</span></td>
          <td>${statusHtml}</td>
          <td class="url-cell" title="${escapeHtml(req.url)}">${escapeHtml(displayUrl)}</td>
          <td class="mono">${escapeHtml(timeStr)}</td>
          <td class="mono">${escapeHtml(sizeStr)}</td>
        </tr>
      `;
    })
    .join('');

  const selectedReq = state.selectedNetworkId ? bucket.requests.get(state.selectedNetworkId) : null;
  if (!selectedReq) {
    detailPane.innerHTML = '<div class="empty-state">Select a network request to inspect headers and payloads.</div>';
    return;
  }

  let bodyHtml = '';
  if (state.networkSubtab === 'overview') {
    bodyHtml = `
      <div class="kv-row"><span class="kv-key">URL</span><span class="kv-val">${escapeHtml(selectedReq.url)}</span></div>
      <div class="kv-row"><span class="kv-key">Method</span><span class="kv-val">${escapeHtml(selectedReq.method)} (${escapeHtml(selectedReq.transport)})</span></div>
      <div class="kv-row"><span class="kv-key">Status</span><span class="kv-val">${escapeHtml(String(selectedReq.status ?? selectedReq.phase))} ${escapeHtml(selectedReq.statusText ?? '')}</span></div>
      <div class="kv-row"><span class="kv-key">Duration</span><span class="kv-val">${escapeHtml(String(selectedReq.durationMs ?? '-'))} ms</span></div>
      ${selectedReq.errorMessage ? `<div class="kv-row"><span class="kv-key">Error</span><span class="kv-val status-err">${escapeHtml(selectedReq.errorMessage)}</span></div>` : ''}
    `;
  } else if (state.networkSubtab === 'headers') {
    bodyHtml = `
      <h4>Request Headers</h4>
      <pre class="code-block">${escapeHtml(prettyJson(selectedReq.headers))}</pre>
      <h4>Response Headers</h4>
      <pre class="code-block">${escapeHtml(prettyJson(selectedReq.responseHeaders ?? {}))}</pre>
    `;
  } else if (state.networkSubtab === 'request') {
    bodyHtml = `<pre class="code-block">${escapeHtml(prettyJson(selectedReq.requestBody ?? null))}</pre>`;
  } else {
    bodyHtml = `<pre class="code-block">${escapeHtml(prettyJson(selectedReq.responseBody ?? null))}</pre>`;
  }

  detailPane.innerHTML = `
    <div class="detail-header">
      <strong class="mono">${escapeHtml(selectedReq.method)} ${escapeHtml(selectedReq.status ?? selectedReq.phase)}</strong>
      <div class="detail-actions">
        <button class="btn btn-ghost" id="copyCurlBtn" type="button">Copy cURL</button>
        <button class="btn btn-primary" id="replayReqBtn" type="button">Replay</button>
      </div>
    </div>
    <div class="subtabs">
      <button class="chip ${state.networkSubtab === 'overview' ? 'active' : ''}" data-nsub="overview" type="button">Overview</button>
      <button class="chip ${state.networkSubtab === 'headers' ? 'active' : ''}" data-nsub="headers" type="button">Headers</button>
      <button class="chip ${state.networkSubtab === 'request' ? 'active' : ''}" data-nsub="request" type="button">Request</button>
      <button class="chip ${state.networkSubtab === 'response' ? 'active' : ''}" data-nsub="response" type="button">Response</button>
    </div>
    ${bodyHtml}
  `;

  detailPane.querySelectorAll('[data-nsub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.networkSubtab = btn.dataset.nsub;
      renderNetwork();
    });
  });

  document.getElementById('copyCurlBtn')?.addEventListener('click', () => {
    navigator.clipboard?.writeText(buildCurlFromRequest(selectedReq));
  });

  document.getElementById('replayReqBtn')?.addEventListener('click', () => {
    sendAction({
      type: 'network.replay',
      requestId: selectedReq.requestId,
      url: selectedReq.url,
      method: selectedReq.method,
      headers: selectedReq.headers ?? {},
      body:
        typeof selectedReq.requestBody === 'string'
          ? selectedReq.requestBody
          : selectedReq.requestBody !== undefined
            ? JSON.stringify(selectedReq.requestBody)
            : undefined,
    });
  });
}

function renderTreeNodes(node, depth, query) {
  if (!node) return '';
  const matchesSelf = !query || node.name.toLowerCase().includes(query);
  const childrenHtml = (node.children || [])
    .map((child) => renderTreeNodes(child, depth + 1, query))
    .join('');

  if (!matchesSelf && !childrenHtml) {
    return '';
  }

  const selected = node.id === state.selectedInspectorNodeId ? 'selected' : '';
  const tagClass = node.kind === 'host' ? 'tree-tag-host' : 'tree-tag-component';
  const keyBadge = node.key ? `<span class="tree-key">key="${escapeHtml(node.key)}"</span>` : '';

  return `
    <div class="tree-node-row ${selected}" data-node-id="${escapeHtml(node.id)}" style="padding-left: ${depth * 14 + 6}px">
      <span class="${tagClass}">&lt;${escapeHtml(node.name)}&gt;</span>
      ${keyBadge}
    </div>
    ${childrenHtml}
  `;
}

function renderInspector() {
  const toggleBtn = document.getElementById('toggleInspectModeBtn');
  toggleBtn.textContent = `Touch to Inspect: ${state.inspectMode ? 'ON' : 'OFF'}`;
  toggleBtn.classList.toggle('active-toggle', state.inspectMode);

  const treePane = document.getElementById('inspectorTreePane');
  const detailPane = document.getElementById('inspectorDetailPane');
  const bucket = activeBucket();

  if (!bucket || !bucket.inspectorTree) {
    treePane.innerHTML =
      '<div class="empty-state">Wrap your app in <code>&lt;DevPulseInspectorRoot&gt;</code> and click Refresh Tree.</div>';
  } else {
    const query = state.inspectorSearch.trim().toLowerCase();
    const html = renderTreeNodes(bucket.inspectorTree, 0, query);
    treePane.innerHTML = html || '<div class="empty-state">No components match your filter.</div>';
    treePane.querySelectorAll('[data-node-id]').forEach((row) => {
      row.addEventListener('click', () => {
        const nodeId = row.dataset.nodeId;
        state.selectedInspectorNodeId = nodeId;
        sendAction({ type: 'inspector.highlightNode', nodeId });
        renderInspector();
      });
    });
  }

  const node = bucket?.selectedNode;
  if (!node) {
    detailPane.innerHTML =
      '<div class="empty-state">Select an element from the tree or tap on the device.</div>';
    return;
  }

  const bounds = node.bounds;
  const boundsHtml = bounds
    ? `
      <div class="box-grid">
        <div class="metric-box"><div class="metric-box-label">X</div><div class="metric-box-val">${bounds.x}</div></div>
        <div class="metric-box"><div class="metric-box-label">Y</div><div class="metric-box-val">${bounds.y}</div></div>
        <div class="metric-box"><div class="metric-box-label">Width</div><div class="metric-box-val">${bounds.width}</div></div>
        <div class="metric-box"><div class="metric-box-label">Height</div><div class="metric-box-val">${bounds.height}</div></div>
      </div>
    `
    : '<p class="muted">Layout bounds not measured for this node.</p>';

  const sourceHtml = node.source
    ? `<p class="mono muted">${escapeHtml(node.source.fileName)}:${node.source.lineNumber ?? ''}</p>`
    : '';

  detailPane.innerHTML = `
    <div class="detail-header">
      <strong class="mono">&lt;${escapeHtml(node.name)}&gt;</strong>
      <span class="badge badge-log">${escapeHtml(node.kind)}</span>
    </div>
    ${sourceHtml}
    ${boundsHtml}
    <h4>Live Style Override</h4>
    <form class="style-editor-form" id="styleOverrideForm">
      <input class="input" id="stylePropName" placeholder="property (e.g. backgroundColor)" required />
      <input class="input" id="stylePropValue" placeholder="value (e.g. #38bdf8 or 16)" required />
      <button class="btn btn-primary" type="submit">Apply</button>
    </form>
    <h4>Computed Style</h4>
    <pre class="code-block">${escapeHtml(prettyJson(node.style ?? {}))}</pre>
    <h4>Props</h4>
    <pre class="code-block">${escapeHtml(prettyJson(node.props ?? {}))}</pre>
  `;

  document.getElementById('styleOverrideForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const key = document.getElementById('stylePropName').value.trim();
    const rawVal = document.getElementById('stylePropValue').value.trim();
    if (!key) return;
    let parsed = rawVal;
    if (rawVal === 'true') parsed = true;
    else if (rawVal === 'false') parsed = false;
    else if (rawVal !== '' && !Number.isNaN(Number(rawVal))) parsed = Number(rawVal);

    sendAction({
      type: 'inspector.updateStyle',
      nodeId: node.id,
      stylePatch: { [key]: parsed },
    });
  });
}

function renderStorage() {
  const tbody = document.getElementById('storageTableBody');
  const detailPane = document.getElementById('storageDetailPane');
  const bucket = activeBucket();

  if (!bucket) {
    tbody.innerHTML = '';
    detailPane.innerHTML = '<div class="empty-state">Connect a React Native session to inspect storage.</div>';
    return;
  }

  const query = state.storageSearch.trim().toLowerCase();
  const entries = bucket.storageEntries.filter((e) => e.key.toLowerCase().includes(query));

  tbody.innerHTML = entries
    .map((entry) => {
      const selected = entry.key === state.selectedStorageKey && !state.creatingStorageKey ? 'selected' : '';
      return `
        <tr data-storage-key="${escapeHtml(entry.key)}" class="${selected}">
          <td class="mono">${escapeHtml(entry.key)}</td>
          <td class="url-cell">${escapeHtml(entry.value ?? 'null')}</td>
        </tr>
      `;
    })
    .join('');

  if (state.creatingStorageKey) {
    detailPane.innerHTML = `
      <div class="detail-header"><strong>Add Storage Key</strong></div>
      <form class="form-stack" id="createStorageForm">
        <input class="input" id="newStorageKeyInput" placeholder="Key name" required />
        <textarea class="textarea" id="newStorageValInput" placeholder="Value string or JSON"></textarea>
        <div class="detail-actions">
          <button class="btn btn-primary" type="submit">Save Key</button>
          <button class="btn btn-ghost" id="cancelCreateStorageBtn" type="button">Cancel</button>
        </div>
      </form>
    `;
    document.getElementById('createStorageForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const key = document.getElementById('newStorageKeyInput').value.trim();
      const value = document.getElementById('newStorageValInput').value;
      if (!key) return;
      state.creatingStorageKey = false;
      state.selectedStorageKey = key;
      sendAction({ type: 'storage.set', key, value });
    });
    document.getElementById('cancelCreateStorageBtn')?.addEventListener('click', () => {
      state.creatingStorageKey = false;
      renderStorage();
    });
    return;
  }

  const entry = bucket.storageEntries.find((e) => e.key === state.selectedStorageKey);
  if (!entry) {
    detailPane.innerHTML =
      '<div class="empty-state">Select a storage key to view or edit its value.</div>';
    return;
  }

  detailPane.innerHTML = `
    <div class="detail-header">
      <strong class="mono">${escapeHtml(entry.key)}</strong>
      <button class="btn btn-danger" id="deleteStorageKeyBtn" type="button">Delete</button>
    </div>
    <form class="form-stack" id="editStorageForm">
      <textarea class="textarea" id="editStorageValueInput">${escapeHtml(entry.value ?? '')}</textarea>
      <button class="btn btn-primary" type="submit">Save Changes</button>
    </form>
  `;

  document.getElementById('editStorageForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const value = document.getElementById('editStorageValueInput').value;
    sendAction({ type: 'storage.set', key: entry.key, value });
  });

  document.getElementById('deleteStorageKeyBtn')?.addEventListener('click', () => {
    sendAction({ type: 'storage.remove', key: entry.key });
    state.selectedStorageKey = null;
  });
}

function renderStateAndPerf() {
  const bucket = activeBucket();
  const svg = document.getElementById('fpsSparkline');
  const perfLabel = document.getElementById('perfStatsLabel');
  const benchList = document.getElementById('benchmarksList');
  const stateList = document.getElementById('stateListPane');
  const stateDetail = document.getElementById('stateDetailPane');

  if (!bucket || bucket.fpsSamples.length === 0) {
    perfLabel.textContent = 'Waiting for samples…';
    svg.innerHTML = '';
  } else {
    const samples = bucket.fpsSamples;
    const latest = samples[samples.length - 1];
    perfLabel.textContent = `${latest.fps} FPS • ${latest.frameTimeMs} ms/frame • ${latest.droppedFrames} dropped`;
    const width = 420;
    const height = 90;
    const points = samples
      .map((s, idx) => {
        const x = samples.length === 1 ? width : (idx / (samples.length - 1)) * width;
        const y = height - Math.min(60, Math.max(0, s.fps)) * (height / 64);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    svg.innerHTML = `<polyline fill="none" stroke="#34d399" stroke-width="2.5" points="${points}" />`;
  }

  if (!bucket || bucket.benchmarks.length === 0) {
    benchList.innerHTML = '<div class="empty-state compact">No benchmarks recorded yet.</div>';
  } else {
    benchList.innerHTML = bucket.benchmarks
      .map((b) => {
        const steps = (b.steps || [])
          .map((s) => `${escapeHtml(s.label)}: +${s.deltaMs}ms`)
          .join(' → ');
        return `
          <div class="timeline-item">
            <div class="timeline-row">
              <strong>${escapeHtml(b.name)}</strong>
              <span class="badge badge-benchmark">${b.totalMs} ms</span>
            </div>
            <div class="muted mono">${steps || 'Single interval'}</div>
          </div>
        `;
      })
      .join('');
  }

  if (!bucket || bucket.stateSnapshots.length === 0) {
    stateList.innerHTML = '<div class="empty-state compact">No state updates recorded yet.</div>';
    stateDetail.innerHTML = '<div class="empty-state compact">Select a snapshot to inspect state payload.</div>';
    return;
  }

  stateList.innerHTML = bucket.stateSnapshots
    .map((snap) => {
      const selected = snap.id === state.selectedStateId ? 'selected' : '';
      return `
        <div class="tree-node-row ${selected}" data-state-id="${escapeHtml(snap.id)}">
          <span class="time-text">${formatTime(snap.timestamp)}</span>
          <span class="badge badge-state">${escapeHtml(snap.storeName)}</span>
          <span class="mono">${escapeHtml(snap.actionName || 'snapshot')}</span>
        </div>
      `;
    })
    .join('');

  stateList.querySelectorAll('[data-state-id]').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedStateId = el.dataset.stateId;
      renderStateAndPerf();
    });
  });

  const activeSnap =
    bucket.stateSnapshots.find((s) => s.id === state.selectedStateId) ?? bucket.stateSnapshots[0];
  stateDetail.innerHTML = `<pre class="code-block">${escapeHtml(prettyJson(activeSnap.state))}</pre>`;
}

function renderCommands() {
  const grid = document.getElementById('commandsGrid');
  const outputPre = document.getElementById('commandOutputPre');
  const bucket = activeBucket();

  if (!bucket || bucket.commands.length === 0) {
    grid.innerHTML = '<div class="empty-state">No custom commands registered by this session yet.</div>';
  } else {
    grid.innerHTML = bucket.commands
      .map((cmd) => {
        const argsFields = (cmd.args || [])
          .map(
            (arg) => `
              <input
                class="input"
                data-cmd-arg="${escapeHtml(cmd.id)}:${escapeHtml(arg.name)}"
                placeholder="${escapeHtml(arg.name)} (${escapeHtml(arg.type)})"
                value="${arg.defaultValue !== undefined ? escapeHtml(String(arg.defaultValue)) : ''}"
              />
            `,
          )
          .join('');

        return `
          <div class="command-card">
            <strong>${escapeHtml(cmd.title)}</strong>
            ${cmd.description ? `<span class="muted">${escapeHtml(cmd.description)}</span>` : ''}
            ${argsFields}
            <button class="btn btn-primary" data-run-cmd="${escapeHtml(cmd.id)}" type="button">
              Run Command
            </button>
          </div>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-run-cmd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const commandId = btn.dataset.runCmd;
        const args = {};
        grid.querySelectorAll(`[data-cmd-arg^="${commandId}:"]`).forEach((input) => {
          const argName = input.dataset.cmdArg.split(':')[1];
          args[argName] = input.value;
        });
        sendAction({ type: 'command.execute', commandId, args });
      });
    });
  }

  outputPre.textContent = bucket?.commandOutput
    ? prettyJson(bucket.commandOutput)
    : 'Run a command to view its output.';
}

function renderActiveTab() {
  updateCounters();
  switch (state.activeTab) {
    case 'timeline':
      renderTimeline();
      break;
    case 'network':
      renderNetwork();
      break;
    case 'inspector':
      renderInspector();
      break;
    case 'storage':
      renderStorage();
      break;
    case 'state':
      renderStateAndPerf();
      break;
    case 'commands':
      renderCommands();
      break;
    default:
      break;
  }
}

function connectWebSocket() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${protocol}//${location.host}/ws`);
  state.ws = ws;

  ws.onopen = () => {
    state.connected = true;
    updateConnectionUi();
    ws.send(JSON.stringify({ kind: 'hello', role: 'dashboard' }));
  };

  ws.onmessage = (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }

    if (msg.kind === 'sessions') {
      state.sessions = msg.sessions || [];
      updateSessionSelect();
      renderActiveTab();
    } else if (msg.kind === 'history') {
      for (const envelope of msg.events || []) {
        ingestEnvelope(envelope);
      }
      renderActiveTab();
    } else if (msg.kind === 'event' && msg.envelope) {
      ingestEnvelope(msg.envelope);
      renderActiveTab();
    }
  };

  ws.onclose = () => {
    state.connected = false;
    updateConnectionUi();
    setTimeout(connectWebSocket, 1500);
  };
}

function bindEvents() {
  document.getElementById('navList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    state.activeTab = btn.dataset.tab;
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    document.getElementById(`tab-${state.activeTab}`).classList.add('active');
    renderActiveTab();
  });

  document.getElementById('sessionSelect').addEventListener('change', (e) => {
    state.activeSessionId = e.target.value;
    renderActiveTab();
  });

  document.getElementById('clearSessionBtn').addEventListener('click', () => {
    if (!state.activeSessionId) return;
    state.bySession.delete(state.activeSessionId);
    renderActiveTab();
  });

  document.getElementById('timelineSearch').addEventListener('input', (e) => {
    state.timelineSearch = e.target.value;
    renderTimeline();
  });

  document.getElementById('timelineFilters').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-filter]');
    if (!chip) return;
    state.timelineFilter = chip.dataset.filter;
    document.querySelectorAll('#timelineFilters .chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    renderTimeline();
  });

  document.getElementById('networkSearch').addEventListener('input', (e) => {
    state.networkSearch = e.target.value;
    renderNetwork();
  });

  document.getElementById('networkMethodFilter').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-method]');
    if (!chip) return;
    state.networkMethod = chip.dataset.method;
    document.querySelectorAll('#networkMethodFilter .chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    renderNetwork();
  });

  document.getElementById('networkTableBody').addEventListener('click', (e) => {
    const row = e.target.closest('[data-request-id]');
    if (!row) return;
    state.selectedNetworkId = row.dataset.requestId;
    renderNetwork();
  });

  document.getElementById('toggleInspectModeBtn').addEventListener('click', () => {
    state.inspectMode = !state.inspectMode;
    sendAction({ type: 'inspector.toggle', active: state.inspectMode });
    renderInspector();
  });

  document.getElementById('refreshTreeBtn').addEventListener('click', () => {
    sendAction({ type: 'inspector.refreshTree' });
  });

  document.getElementById('clearHighlightBtn').addEventListener('click', () => {
    state.selectedInspectorNodeId = null;
    sendAction({ type: 'inspector.highlightNode', nodeId: null });
    renderInspector();
  });

  document.getElementById('clearStyleOverridesBtn').addEventListener('click', () => {
    sendAction({ type: 'inspector.clearStyleOverrides' });
  });

  document.getElementById('inspectorSearch').addEventListener('input', (e) => {
    state.inspectorSearch = e.target.value;
    renderInspector();
  });

  document.getElementById('refreshStorageBtn').addEventListener('click', () => {
    sendAction({ type: 'storage.list' });
  });

  document.getElementById('newStorageKeyBtn').addEventListener('click', () => {
    state.creatingStorageKey = true;
    renderStorage();
  });

  document.getElementById('clearStorageBtn').addEventListener('click', () => {
    if (window.confirm('Clear all keys in connected app storage?')) {
      sendAction({ type: 'storage.clear' });
      state.selectedStorageKey = null;
    }
  });

  document.getElementById('storageSearch').addEventListener('input', (e) => {
    state.storageSearch = e.target.value;
    renderStorage();
  });

  document.getElementById('storageTableBody').addEventListener('click', (e) => {
    const row = e.target.closest('[data-storage-key]');
    if (!row) return;
    state.creatingStorageKey = false;
    state.selectedStorageKey = row.dataset.storageKey;
    renderStorage();
  });
}

bindEvents();
connectWebSocket();
