// Renders the Today view AND is reused by the day-detail modal.
async function renderDayEditor(record, opts = {}) {
  const onChange = opts.onChange || (() => {});
  const wrap = document.createElement('div');
  const counts = await recentCheckCounts(record.date);
  const unlocked = await computeUnlockedSet(record.date, counts);
  const unlockedCount = unlocked.size;
  let scoreTickTimer = null;
  let saveTimer = null;
  const debouncedSave = (rec) => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => onChange(rec), 250);
  };

  // Header card: progress bar, daily score, unlocked count, score-change countdown
  const progressCard = document.createElement('div');
  progressCard.className = 'card';
  const scoreToBeat = await computeScoreToBeat(record.date);
  const bestScore = await computeBestScore(record.date);
  const proj = await projectUnlockTimes();
  const momObj = await computeMomentum(record.date);
  const momentum = momObj?.pct;
  const momCol = momentumColor(momentum);
  const debugOn = !!(await getSetting('debugMomentum'));

  // Streak banner above momentum
  try {
    const streakNow = (typeof computeStreak === 'function') ? await computeStreak() : 0;
    const sb = document.createElement('div');
    sb.className = 'today-streak-banner';
    sb.innerHTML = `<span class="today-streak-num">${streakNow}</span><span class="today-streak-fire">🔥</span>`;
    wrap.appendChild(sb);
  } catch (_) {}

  const momCard = document.createElement('div');
  momCard.className = 'momentum-card' + (momentum != null && momentum >= 100 ? ' glow' : '') + (momentum == null ? ' empty' : '');
  let dbgHtml = '';
  if (debugOn && momObj?.debug) {
    const d = momObj.debug;
    if (d.reason) {
      dbgHtml = `<div class="mom-debug">${d.reason}</div>`;
    } else {
      const fmt = (n) => Math.round(n).toLocaleString();
      const past6Lines = (d.past6Scores || []).map((p) => `${p.date.slice(5)}: ${fmt(p.score)}`).join(' · ');
      const top2Lines = (d.top2 || []).map((p) => `${p.date.slice(5)} ${fmt(p.score)}`).join(' + ');
      // Streak bonus included in debug pane.
      let streakLine = '';
      try {
        const streak = (typeof computeStreak === 'function') ? await computeStreak() : 0;
        const bonus = (typeof streakBonusPoints === 'function') ? await streakBonusPoints(streak, momentum || 0) : 0;
        streakLine = `<div>Streak: <strong>${streak}</strong> day${streak === 1 ? '' : 's'} · Bonus: <strong>+${bonus}</strong> pts (base ${Math.min(500, streak * 10)} × min(momentum, 125%))</div>`;
      } catch (_) {}
      dbgHtml = `
        <div class="mom-debug">
          <div>Past 6 days: ${past6Lines || '—'}</div>
          <div>Sum past 6: <strong>${fmt(d.sumPast6)}</strong> · Top 2: ${top2Lines || '—'} = ${fmt(d.top2Sum)} · Avg ${fmt(d.top2Avg)}</div>
          <div>Today: <strong>${fmt(d.todayScore)}</strong> · Yesterday: <strong>${fmt(d.yesterdayScore)}</strong> · Avg <strong>${fmt(d.tyAvg)}</strong></div>
          <div>(${fmt(d.sumPast6)} ÷ (${fmt(d.top2Sum)} × 3)) × (${fmt(d.tyAvg)} ÷ ${fmt(d.top2Avg)})</div>
          <div>= ${d.factorA.toFixed(3)} × ${d.factorB.toFixed(3)} × 100 = ${momentum}%</div>
          ${streakLine}
        </div>
      `;
    }
  }
  // Find next incomplete unlocked goal — first goal in QUESTIONS order
  // (which already includes customs in their inserted positions) with value === 0.
  function _nextGoal(uSet) {
    // Essentials first, then everything else, both in canonical order.
    const ordered = [
      ...QUESTIONS.filter((q) => q.anchor),
      ...QUESTIONS.filter((q) => !q.anchor),
    ];
    for (const q of ordered) {
      if (!uSet.has(q.id)) continue;
      const v = record.questions[q.id]?.value ?? 0;
      if (v === 0) return q;
    }
    return null;
  }
  function _upNextHtml(g) {
    if (!g) return `<div class="mom-upnext muted"><span class="mom-upnext-label">Up Next:</span> <span class="mom-upnext-text">All unlocked goals worked on today</span></div>`;
    return `<div class="mom-upnext"><span class="mom-upnext-label">Up Next:</span> <span class="mom-upnext-text">${g.displayNum}. ${escapeHtml((g.emoji || '') + ' ' + g.text).slice(0, 70)}</span></div>`;
  }
  // Weakest essential = lowest current value among unlocked essentials.
  // Ties resolve to the uppermost in canonical order.
  function _weakestEssential() {
    let best = null;
    for (const q of QUESTIONS) {
      if (!q.anchor) continue;
      if (!unlocked.has(q.id)) continue;
      const v = record.questions[q.id]?.value ?? 0;
      if (best == null || v < best.v) best = { q, v };
    }
    return best;
  }
  function _weakestHtml(w) {
    if (!w) return '';
    return `<div class="mom-weakest"><span class="mom-upnext-label">Weakest Essential:</span> <span class="mom-upnext-text">${w.q.displayNum}. ${escapeHtml((w.q.emoji || '') + ' ' + w.q.text).slice(0, 70)} <span class="muted">· ${w.v}</span></span></div>`;
  }
  const nextGoal = _nextGoal(unlocked);
  const nextHtml = _upNextHtml(nextGoal);
  const weakHtml = _weakestHtml(_weakestEssential());
  momCard.innerHTML = `
    <div class="mom-value-wrap"><span class="mom-value" style="color:${momCol};">${momentum == null ? '—' : momentum + '<span class="mom-pct">%</span>'}</span></div>
    <div class="mom-label-wrap"><span class="mom-label">Momentum</span></div>
    ${nextHtml}
    ${weakHtml}
    <div class="mom-debug-slot"></div>
  `;
  if (dbgHtml) momCard.querySelector('.mom-debug-slot').innerHTML = dbgHtml;
  wrap.appendChild(momCard);
  fitMomentumText(momCard);

  async function refreshMomentum() {
    const m = await computeMomentum(record.date);
    const pct = m?.pct;
    const valEl = momCard.querySelector('.mom-value');
    if (valEl) {
      valEl.innerHTML = pct == null ? '—' : pct + '<span class="mom-pct">%</span>';
      valEl.style.color = momentumColor(pct);
    }
    momCard.classList.toggle('glow', pct != null && pct >= 100);
    const dbg = !!(await getSetting('debugMomentum'));
    const slot = momCard.querySelector('.mom-debug-slot');
    if (slot) {
      if (dbg && m?.debug && !m.debug.reason) {
        const d = m.debug;
        const fmt2 = (n) => Math.round(n).toLocaleString();
        const past6Lines = (d.past6Scores || []).map((p) => `${p.date.slice(5)}: ${fmt2(p.score)}`).join(' · ');
        const top2Lines = (d.top2 || []).map((p) => `${p.date.slice(5)} ${fmt2(p.score)}`).join(' + ');
        let streakLine = '';
        try {
          const streak = (typeof computeStreak === 'function') ? await computeStreak() : 0;
          const bonus = (typeof streakBonusPoints === 'function') ? await streakBonusPoints(streak, pct || 0) : 0;
          streakLine = `<div>Streak: <strong>${streak}</strong> day${streak === 1 ? '' : 's'} · Bonus: <strong>+${bonus}</strong> pts (base ${Math.min(500, streak * 10)} × min(momentum, 125%))</div>`;
        } catch (_) {}
        slot.innerHTML = `
          <div class="mom-debug">
            <div>Past 6 days: ${past6Lines || '—'}</div>
            <div>Sum past 6: <strong>${fmt2(d.sumPast6)}</strong> · Top 2: ${top2Lines || '—'} = ${fmt2(d.top2Sum)} · Avg ${fmt2(d.top2Avg)}</div>
            <div>Today: <strong>${fmt2(d.todayScore)}</strong> · Yesterday: <strong>${fmt2(d.yesterdayScore)}</strong> · Avg <strong>${fmt2(d.tyAvg)}</strong></div>
            <div>(${fmt2(d.sumPast6)} ÷ (${fmt2(d.top2Sum)} × 3)) × (${fmt2(d.tyAvg)} ÷ ${fmt2(d.top2Avg)})</div>
            <div>= ${d.factorA.toFixed(3)} × ${d.factorB.toFixed(3)} × 100 = ${pct}%</div>
            ${streakLine}
          </div>`;
      } else {
        slot.innerHTML = '';
      }
    }
    fitMomentumText(momCard);
    // Live Best — if today's score beats the stored best, bump the tile.
    try {
      const newBest = await computeBestScore(record.date);
      const bestEl = wrap.querySelector('#ed-best');
      if (bestEl) bestEl.textContent = newBest.toLocaleString();
    } catch (_) {}
  }
  // Expose so slider input handler can call it
  wrap._refreshMomentum = refreshMomentum;
  progressCard.innerHTML = `
    <div class="progress-row">
      <div class="progress-bar"><div class="progress-fill" id="ed-progress-fill"></div></div>
      <div class="progress-label" id="ed-progress-label">0 / ${unlockedCount}</div>
    </div>
    <div class="score-row score-row-4">
      <div><div class="score-label">To Beat</div><div class="score-value tight" id="ed-beat">${scoreToBeat.toLocaleString()}</div></div>
      <div><div class="score-label">Best</div><div class="score-value tight" id="ed-best">${bestScore.toLocaleString()}</div></div>
      <div><div class="score-label">Score</div><div class="score-value tight" id="ed-score">0</div></div>
      <div><div class="score-label">${proj.target || 75}% By</div><div class="score-value proj tight" id="proj-current">${proj.currentText}</div></div>
    </div>
    <div class="proj-row">
      <div class="proj-line"><span class="proj-label">Unlocked:</span> ${unlockedCount} / ${QUESTIONS.length}</div>
      ${proj.compareHtml || ''}
    </div>
    <div class="score-tick-row" id="ed-tick">Next per-habit −1 in <span id="ed-tick-val">—</span></div>
  `;
  wrap.appendChild(progressCard);

  // Sliders (day scores: circumstances, mood, productivity)
  const slidersCard = document.createElement('div');
  slidersCard.className = 'card';
  slidersCard.innerHTML = `<h3>Day Scores</h3><div class="sliders" id="ed-sliders"></div>`;
  wrap.appendChild(slidersCard);
  const slidersBox = slidersCard.querySelector('#ed-sliders');
  for (const s of SLIDERS) {
    const v = record.sliders[s.id] ?? 0;
    const row = document.createElement('div');
    row.className = 'slider-row ' + s.cls;
    row.innerHTML = `
      <div class="slider-label">${s.label}</div>
      <div class="slider-val" id="val-${s.id}">${v}</div>
      <input class="slider-input" type="range" min="0" max="100" step="1" value="${v}" data-slider="${s.id}">
    `;
    slidersBox.appendChild(row);
    const input = row.querySelector('input');
    const valOut = row.querySelector('.slider-val');
    input.addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      valOut.textContent = val;
      record.sliders[s.id] = val;
      debouncedSave(record);
      autoFetchWeatherIfMissing();
    });
  }

  // Weather (single row, all 4 cells)
  const weatherCard = document.createElement('div');
  weatherCard.className = 'card';
  weatherCard.id = 'ed-weather-card';
  wrap.appendChild(weatherCard);
  function renderWeather() {
    const w = record.weather;
    const t = (v, suf) => v == null ? '—' : v + suf;
    weatherCard.innerHTML = `
      <h3>Weather</h3>
      <div class="weather-grid weather-grid-row">
        <div class="weather-cell"><div class="v">${t(w?.temp6am, '°')}</div><div class="l">6 AM</div></div>
        <div class="weather-cell"><div class="v">${t(w?.temp3pm, '°')}</div><div class="l">3 PM</div></div>
        <div class="weather-cell"><div class="v">${t(w?.realFeel3pm, '°')}</div><div class="l">3 PM Feel</div></div>
        <div class="weather-cell"><div class="v">${w?.precipitation == null ? '—' : (w.precipitation > 0 ? w.precipitation + '"' : 'None')}</div><div class="l">Precip</div></div>
      </div>
      <button class="weather-retry" id="ed-weather-fetch">Refresh weather</button>
      <details style="margin-top:10px;">
        <summary class="muted" style="cursor:pointer;font-size:13px;">Edit manually</summary>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:8px;margin-top:8px;">
          <label class="muted" style="font-size:12px;">6am °F<input class="input-text" type="number" id="m-temp" value="${w?.temp6am ?? ''}"></label>
          <label class="muted" style="font-size:12px;">3pm °F<input class="input-text" type="number" id="m-temp3" value="${w?.temp3pm ?? ''}"></label>
          <label class="muted" style="font-size:12px;">3pm Feel<input class="input-text" type="number" id="m-feel" value="${w?.realFeel3pm ?? ''}"></label>
          <label class="muted" style="font-size:12px;">Precip in<input class="input-text" type="number" step="0.01" id="m-precip" value="${w?.precipitation ?? ''}"></label>
        </div>
      </details>
    `;
    weatherCard.querySelector('#ed-weather-fetch').addEventListener('click', () => fetchWeatherNow(true));
    ['m-temp', 'm-temp3', 'm-feel', 'm-precip'].forEach((id) => {
      const el = weatherCard.querySelector('#' + id);
      el.addEventListener('change', () => {
        if (!record.weather) record.weather = { temp6am: null, temp3pm: null, realFeel3pm: null, precipitation: null, fetchedAt: new Date().toISOString() };
        const t = parseFloat(weatherCard.querySelector('#m-temp').value);
        const t3 = parseFloat(weatherCard.querySelector('#m-temp3').value);
        const f = parseFloat(weatherCard.querySelector('#m-feel').value);
        const p = parseFloat(weatherCard.querySelector('#m-precip').value);
        record.weather.temp6am = isNaN(t) ? null : Math.round(t);
        record.weather.temp3pm = isNaN(t3) ? null : Math.round(t3);
        record.weather.realFeel3pm = isNaN(f) ? null : Math.round(f);
        record.weather.precipitation = isNaN(p) ? null : Math.round(p * 100) / 100;
        record.weather.fetchedAt = record.weather.fetchedAt || new Date().toISOString();
        onChange(record);
        renderWeather();
      });
    });
  }
  async function fetchWeatherNow(showMsg) {
    try {
      const loc = await getSetting('location');
      if (!loc || loc.lat == null) {
        if (showMsg) showToast('Set a location in Settings first');
        return;
      }
      const w = await fetchWeatherForDate(loc.lat, loc.lon, record.date);
      if (!w) { if (showMsg) showToast("That day is too far back to fetch — sorry."); return; }
      record.weather = w;
      onChange(record);
      renderWeather();
      if (showMsg) showToast('Weather updated');
      // Daily cloud backup hook for admin sessions.
      try { if (typeof maybeDailyBackup === 'function') maybeDailyBackup(); } catch (_) {}
    } catch (e) {
      if (showMsg) showToast(e.message || 'Weather fetch failed');
    }
  }
  let _weatherAutoFetched = false;
  function autoFetchWeatherIfMissing() {
    if (_weatherAutoFetched) return;
    _weatherAutoFetched = true;
    if (!record.weather || record.weather.temp6am == null) {
      fetchWeatherNow(false);
    }
  }
  renderWeather();

  // Pillars + habit sliders
  for (const p of PILLARS) {
    const qs = questionsByPillar(p.id);
    if (!qs.length) continue;
    const anyUnlocked = qs.some((q) => unlocked.has(q.id));
    const pillar = document.createElement('div');
    pillar.className = 'pillar ' + p.id + (anyUnlocked ? '' : ' collapsed');
    pillar.innerHTML = `
      <div class="pillar-head">
        <div>
          <div class="pillar-name">${p.symbol} &nbsp; ${p.name}</div>
          <div class="pillar-meta" data-meta="${p.id}">0 / ${qs.length} answered</div>
        </div>
        <div class="pillar-toggle">▾</div>
      </div>
      <div class="pillar-body" data-body="${p.id}"></div>
    `;
    // Default-collapse pillars whose habits are all locked.
    const anyUnlockedHere = qs.some((q) => unlocked.has(q.id));
    if (!anyUnlockedHere) pillar.classList.add('collapsed');
    pillar.querySelector('.pillar-head').addEventListener('click', () => pillar.classList.toggle('collapsed'));
    const body = pillar.querySelector('[data-body]');
    for (const q of qs) {
      const qrec = record.questions[q.id] || (record.questions[q.id] = { value: 0, note: '', firstSetAt: null });
      if (qrec.value == null) qrec.value = qrec.checked ? 100 : 0;
      const isUnlocked = unlocked.has(q.id);
      const _e = counts[q.id];
      const avg7 = Math.round((_e && typeof _e === 'object') ? (_e.avg || 0) : (_e || 0));
      const days5 = (_e && typeof _e === 'object') ? (_e.daysAt50 || 0) : 0;
      const tier = days5 >= 5 ? 'high' : days5 >= 3 ? 'mid' : 'low';
      const row = document.createElement('div');
      row.className = 'q' + (qrec.value > 0 ? ' checked' : '') + (isUnlocked ? '' : ' locked') + (q.anchor ? ' anchor' : '');
      row.dataset.qid = q.id;
      row.innerHTML = `
        <div class="q-body">
          <div class="q-text"><span class="q-num">${q.displayNum}.</span> <span class="q-emoji">${q.emoji || ''}</span> ${escapeHtml(q.text)}${q.anchor ? ' <span class="q-star">★ Essential</span>' : ''}</div>
          <div class="q-note">${escapeHtml(q.note)}</div>
          <div class="q-slider-row">
            <input type="range" class="q-slider" min="0" max="100" step="5" value="${qrec.value}" ${isUnlocked ? '' : 'disabled'} data-q="${q.id}">
            <span class="q-val" data-val="${q.id}">${qrec.value}</span>
          </div>
          <div class="q-meta-row">
            <span class="q-streak ${tier}" title="Days at ≥50% in last 30 days">${days5} / 30 days ≥50% &middot; avg ${avg7}</span>
            <span class="q-points-badge" data-points="${q.id}" style="display:none;"></span>
          </div>
          ${q.imageDataUrl ? `<div class="q-image${qrec.note ? ' open' : ''}"><img src="${q.imageDataUrl}" alt=""></div>` : ''}
          <textarea class="q-noteinput${qrec.note ? ' open' : ''}" placeholder="Add a note for #${q.displayNum}…" data-note="${q.id}">${escapeHtml(qrec.note || '')}</textarea>
        </div>
        <button type="button" class="q-expand${qrec.note ? ' open' : ''}" aria-label="Toggle note">+</button>
      `;
      body.appendChild(row);

      const slider = row.querySelector('.q-slider');
      const valOut = row.querySelector('.q-val');
      let preInputZero = qrec.value === 0;
      let momTimer = null;
      slider.addEventListener('input', async () => {
        const v = parseInt(slider.value, 10);
        qrec.value = v;
        valOut.textContent = v;
        if (v > 0 && !qrec.firstSetAt) qrec.firstSetAt = new Date().toISOString();
        if (v === 0) qrec.firstSetAt = null;
        row.classList.toggle('checked', v > 0);
        await renderPointsBadge(row, q.id);
        debouncedSave(record);
        autoFetchWeatherIfMissing();
        await refreshStreaksAndUnlocks();
        clearTimeout(momTimer);
        momTimer = setTimeout(async () => {
          await saveDay(record);
          if (typeof wrap._refreshMomentum === 'function') wrap._refreshMomentum();
        }, 350);
      });
      slider.addEventListener('pointerdown', () => { preInputZero = qrec.value === 0; });
      slider.addEventListener('change', async () => {
        const isNowZero = qrec.value === 0;
        if (isNowZero) {
          playUncheckSound();
        } else {
          playCheckSound();
          flashCheck(row);
        }
        preInputZero = isNowZero;
      });
      // Double-tap the row text to toggle 0 ↔ 100 (quick check off).
      let _lastRowTap = 0;
      const tapZone = row.querySelector('.q-text');
      if (tapZone) {
        tapZone.addEventListener('click', async () => {
          const now = Date.now();
          if (now - _lastRowTap < 380) {
            _lastRowTap = 0;
            if (!isUnlocked) return;
            const next = qrec.value > 0 ? 0 : 100;
            qrec.value = next;
            slider.value = next;
            valOut.textContent = next;
            if (next > 0) {
              if (!qrec.firstSetAt) qrec.firstSetAt = new Date().toISOString();
              playCheckSound(); flashCheck(row);
            } else {
              qrec.firstSetAt = null;
              playUncheckSound();
            }
            row.classList.toggle('checked', next > 0);
            await renderPointsBadge(row, q.id);
            debouncedSave(record);
            await refreshStreaksAndUnlocks();
            preInputZero = next === 0;
            return;
          }
          _lastRowTap = now;
        });
      }

      const noteInput = row.querySelector('.q-noteinput');
      const expandBtn = row.querySelector('.q-expand');
      expandBtn.addEventListener('click', () => {
        noteInput.classList.toggle('open');
        expandBtn.classList.toggle('open');
        const img = row.querySelector('.q-image');
        if (img) img.classList.toggle('open');
        if (noteInput.classList.contains('open')) noteInput.focus();
      });
      noteInput.addEventListener('input', () => {
        qrec.note = noteInput.value;
        debouncedSave(record);
      });
      // Initial points badge
      renderPointsBadge(row, q.id);
    }
    wrap.appendChild(pillar);
  }

  // Today's Notes — text + up to 10 images
  if (!Array.isArray(record.images)) record.images = [];
  const intCard = document.createElement('div');
  intCard.className = 'card';
  intCard.innerHTML = `
    <h3>Today's Notes</h3>
    <textarea class="intentions" id="ed-intentions" placeholder="What's on your mind today…">${escapeHtml(record.intentions || '')}</textarea>
    <div class="img-strip" id="ed-img-strip"></div>
    <div class="row-buttons" style="margin-top:8px;">
      <button class="btn-secondary" id="ed-img-add">📷 Add photo (${record.images.length} / 10)</button>
      <button class="btn-secondary" id="ed-img-edit">✏️ Edit</button>
      <input type="file" id="ed-img-file" accept="image/*" multiple style="display:none;">
    </div>
  `;
  wrap.appendChild(intCard);
  const intArea = intCard.querySelector('#ed-intentions');
  intArea.addEventListener('input', () => {
    record.intentions = intArea.value;
    debouncedSave(record);
  });
  const strip = intCard.querySelector('#ed-img-strip');
  function paintImages() {
    strip.innerHTML = '';
    for (const img of record.images) {
      const t = document.createElement('div');
      t.className = 'img-thumb';
      t.innerHTML = `<img src="${img.dataUrl}" alt=""><button class="img-del" aria-label="Delete">×</button>`;
      t.querySelector('.img-del').addEventListener('click', () => {
        record.images = record.images.filter((x) => x.id !== img.id);
        intCard.querySelector('#ed-img-add').textContent = `📷 Add photo (${record.images.length} / 10)`;
        paintImages();
        debouncedSave(record);
      });
      t.querySelector('img').addEventListener('click', () => {
        const overlay = document.createElement('div');
        overlay.className = 'img-overlay';
        overlay.innerHTML = `<img src="${img.dataUrl}" alt="">`;
        overlay.addEventListener('click', () => overlay.remove());
        document.body.appendChild(overlay);
      });
      strip.appendChild(t);
    }
  }
  paintImages();
  const fileIn = intCard.querySelector('#ed-img-file');
  const editBtn = intCard.querySelector('#ed-img-edit');
  editBtn.addEventListener('click', () => {
    strip.classList.toggle('editing');
    editBtn.textContent = strip.classList.contains('editing') ? '✓ Done' : '✏️ Edit';
  });
  intCard.querySelector('#ed-img-add').addEventListener('click', () => {
    if (record.images.length >= 10) { showToast('Limit of 10 photos per day'); return; }
    fileIn.click();
  });
  fileIn.addEventListener('change', async () => {
    const remaining = 10 - record.images.length;
    if (remaining <= 0) { showToast('Limit of 10 photos per day'); fileIn.value = ''; return; }
    const files = Array.from(fileIn.files || []).slice(0, remaining);
    let added = 0;
    for (const f of files) {
      if (record.images.length >= 10) break;
      try {
        const dataUrl = await compressImage(f, 1280, 0.78);
        record.images.push({ id: 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), dataUrl, takenAt: new Date().toISOString() });
        added++;
      } catch (e) { showToast('Image add failed'); }
    }
    if ((fileIn.files?.length || 0) > remaining) showToast(`Only ${added} added — daily limit is 10`);
    fileIn.value = '';
    intCard.querySelector('#ed-img-add').textContent = `📷 Add photo (${record.images.length} / 10)`;
    paintImages();
    debouncedSave(record);
  });

  // Last edited
  const lastEdited = document.createElement('div');
  lastEdited.className = 'last-edited';
  wrap.appendChild(lastEdited);
  function renderLastEdited() {
    if (!record.lastEditedAt) { lastEdited.textContent = 'Not yet saved'; return; }
    const d = new Date(record.lastEditedAt);
    const txt = 'Last edited: ' + d.toLocaleString();
    lastEdited.innerHTML = txt + (isLateEdit(record) ? '<span class="late-badge">Late edit</span>' : '');
  }
  renderLastEdited();

  async function renderPointsBadge(row, qid) {
    const badge = row.querySelector(`.q-points-badge[data-points="${qid}"]`);
    if (!badge) return;
    const qr = record.questions[qid];
    const v = qr ? (qr.value != null ? qr.value : (qr.checked ? 100 : 0)) : 0;
    if (v > 0) {
      const pts = await pointsForCheck(record, qid);
      badge.textContent = '+' + pts.toLocaleString();
      badge.style.display = '';
    } else {
      badge.textContent = '';
      badge.style.display = 'none';
    }
  }

  function _refreshUpNext(uSet) {
    const wrapEl = momCard.querySelector('.mom-upnext');
    if (wrapEl) {
      const next = _nextGoal(uSet || unlocked);
      wrapEl.outerHTML = _upNextHtml(next);
    }
    const weakEl = momCard.querySelector('.mom-weakest');
    const w = _weakestEssential();
    if (weakEl) {
      if (w) weakEl.outerHTML = _weakestHtml(w);
      else weakEl.outerHTML = '';
    } else if (w) {
      // Insert weakest below up-next if it wasn't there before.
      const upEl = momCard.querySelector('.mom-upnext');
      if (upEl) upEl.insertAdjacentHTML('afterend', _weakestHtml(w));
    }
  }

  async function refreshStreaksAndUnlocks() {
    const c2 = await recentCheckCounts(record.date);
    const u2 = await computeUnlockedSet(record.date, c2);
    _refreshUpNext(u2);
    for (const q of QUESTIONS) {
      const row = wrap.querySelector(`.q[data-qid="${q.id}"]`);
      if (!row) continue;
      const e2 = c2[q.id];
      const avg = Math.round((e2 && typeof e2 === 'object') ? (e2.avg || 0) : (e2 || 0));
      const d5 = (e2 && typeof e2 === 'object') ? (e2.daysAt50 || 0) : 0;
      const badge = row.querySelector('.q-streak');
      if (badge) {
        badge.textContent = `${d5} / 30 days ≥50% · avg ${avg}`;
        badge.classList.remove('low', 'mid', 'high');
        badge.classList.add(d5 >= 5 ? 'high' : d5 >= 3 ? 'mid' : 'low');
      }
      const slider = row.querySelector('.q-slider');
      const wasUnlocked = !row.classList.contains('locked');
      const nowUnlocked = u2.has(q.id);
      if (wasUnlocked !== nowUnlocked) {
        row.classList.toggle('locked', !nowUnlocked);
        if (slider) slider.disabled = !nowUnlocked;
        const lockSpan = row.querySelector('.q-lock');
        if (nowUnlocked && lockSpan) lockSpan.remove();
        if (!nowUnlocked && !lockSpan) {
          const txt = row.querySelector('.q-text');
          if (txt) txt.insertAdjacentHTML('beforeend', ' <span class="q-lock">🔒 Locked</span>');
        }
      }
    }
  }

  async function updateProgress() {
    let answered = 0;
    for (const q of QUESTIONS) {
      const qr = record.questions[q.id];
      const v = qr ? (qr.value != null ? qr.value : (qr.checked ? 100 : 0)) : 0;
      if (v > 0) answered++;
    }
    const fill = wrap.querySelector('#ed-progress-fill');
    const label = wrap.querySelector('#ed-progress-label');
    if (fill) fill.style.width = unlockedCount ? Math.round((answered / unlockedCount) * 100) + '%' : '0%';
    if (label) label.textContent = answered + ' / ' + unlockedCount;
    for (const p of PILLARS) {
      const meta = wrap.querySelector(`[data-meta="${p.id}"]`);
      if (meta) {
        const qs = questionsByPillar(p.id);
        let done = 0;
        for (const q of qs) {
          const qr = record.questions[q.id];
          const v = qr ? (qr.value != null ? qr.value : (qr.checked ? 100 : 0)) : 0;
          if (v > 0) done++;
        }
        meta.textContent = `${done} / ${qs.length} answered`;
      }
    }
    const sc = await scoreForRecord(record);
    const scoreEl = wrap.querySelector('#ed-score');
    if (scoreEl) scoreEl.textContent = sc.score.toLocaleString();
  }

  // Live "next −1 in" countdown ticker
  function startTicker() {
    if (scoreTickTimer) clearInterval(scoreTickTimer);
    const dropEvery = secondsUntilNextPointDrop();
    let secs = dropEvery;
    const tickEl = wrap.querySelector('#ed-tick-val');
    const tickRow = wrap.querySelector('#ed-tick');
    function fmt(s) {
      const m = Math.floor(s / 60);
      const r = s % 60;
      return m > 0 ? `${m}m ${String(r).padStart(2, '0')}s` : `${r}s`;
    }
    if (tickEl) tickEl.textContent = fmt(secs);
    scoreTickTimer = setInterval(async () => {
      const awake = await isAwakeNow();
      if (!awake) {
        if (tickRow) {
          tickRow.classList.add('sleep');
          tickRow.innerHTML = '😴 Sleep window — score paused';
        }
        return;
      }
      if (tickRow && tickRow.classList.contains('sleep')) {
        tickRow.classList.remove('sleep');
        tickRow.innerHTML = `Next per-habit −1 in <span id="ed-tick-val">${fmt(secs)}</span>`;
      }
      secs--;
      if (secs <= 0) {
        secs = dropEvery;
        await updateProgress();
        for (const q of QUESTIONS) {
          const row = wrap.querySelector(`.q[data-qid="${q.id}"]`);
          if (row) await renderPointsBadge(row, q.id);
        }
      }
      const liveEl = wrap.querySelector('#ed-tick-val');
      if (liveEl) liveEl.textContent = fmt(secs);
    }, 1000);
  }
  startTicker();
  // Stop ticker if element removed
  const observer = new MutationObserver(() => {
    if (!document.body.contains(wrap)) {
      clearInterval(scoreTickTimer);
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  updateProgress();
  wrap.addEventListener('record-saved', () => { renderLastEdited(); updateProgress(); });

  return { element: wrap, refreshLastEdited: renderLastEdited };
}

async function computeMomentum(dateISO) {
  const all = await getAllDays();
  const past = all.filter((r) => r.date < dateISO);
  const n = Math.min(6, past.length);
  if (n < 2) {
    return { pct: null, debug: { reason: `Need at least 2 prior days (have ${past.length})`, n: past.length } };
  }
  const lastN = past.slice(-n);
  const scores = [];
  for (const r of lastN) scores.push({ date: r.date, score: (await scoreForRecord(r)).score });
  const sumLastN = scores.reduce((s, x) => s + x.score, 0);
  const avgLastN = sumLastN / n;
  const sortedDesc = [...scores].sort((a, b) => b.score - a.score);
  const top2 = sortedDesc.slice(0, 2);
  const top2Sum = top2.reduce((s, x) => s + x.score, 0);
  const top2Avg = top2.length ? top2Sum / top2.length : 0;
  const todayRec = all.find((r) => r.date === dateISO);
  const todayScore = todayRec ? (await scoreForRecord(todayRec)).score : 0;
  const yesterdayScore = scores.length ? scores[scores.length - 1].score : 0;
  const tyAvg = (todayScore + yesterdayScore) / 2;
  const debug = {
    n, past6Scores: scores, sumPast6: sumLastN, avgLastN,
    top2, top2Sum, top2Avg, todayScore, yesterdayScore, tyAvg,
    factorA: top2Avg > 0 ? avgLastN / top2Avg : 0,
    factorB: top2Avg > 0 ? tyAvg / top2Avg : 0,
  };
  if (top2Avg === 0) return { pct: 0, debug };
  const momentum = (avgLastN / top2Avg) * (tyAvg / top2Avg);
  if (!isFinite(momentum) || momentum < 0) return { pct: 0, debug };
  return { pct: Math.floor(momentum * 100), debug };
}

function momentumColor(pct) {
  if (pct == null) return 'transparent';
  if (pct <= 0) return '#a89070';
  if (pct < 30) return _lerpHex('#a89070', '#d68030', pct / 30);
  if (pct < 60) return _lerpHex('#d68030', '#e8c040', (pct - 30) / 30);
  if (pct < 90) return _lerpHex('#e8c040', '#1ec45a', (pct - 60) / 30);
  return '#1ec45a';
}
function _lerpHex(a, b, t) {
  const ah = parseInt(a.slice(1), 16), bh = parseInt(b.slice(1), 16);
  const r = Math.round(((ah >> 16) & 0xff) + (((bh >> 16) & 0xff) - ((ah >> 16) & 0xff)) * t);
  const g = Math.round(((ah >> 8) & 0xff) + (((bh >> 8) & 0xff) - ((ah >> 8) & 0xff)) * t);
  const c = Math.round((ah & 0xff) + ((bh & 0xff) - (ah & 0xff)) * t);
  return '#' + ((r << 16) | (g << 8) | c).toString(16).padStart(6, '0');
}

async function computeBestScore(dateISO) {
  const all = await getAllDays();
  // Include TODAY in the comparison so Best becomes dynamic when you beat it.
  if (!all.length) return 99;
  let best = 0;
  for (const r of all) {
    const s = (await scoreForRecord(r)).score;
    if (s > best) best = s;
  }
  return Math.max(99, best);
}

// Score the user must hit today to push their Momentum to exactly 100%, given
// their last-N-day pattern. Solving the same momentum formula:
//   momentum = (avgLastN / top2Avg) × ((today + yesterday)/2 / top2Avg)
//   1 = (avgLastN / top2Avg) × ((today + yesterday)/2 / top2Avg)
//   today = 2 × top2Avg² / avgLastN − yesterday
// Score to beat = average of the top 5 of the last 7 days (excluding today).
async function computeScoreToBeat(dateISO) {
  const all = await getAllDays();
  const past = all.filter((r) => r.date < dateISO);
  if (!past.length) return 99;
  const last7 = past.slice(-7);
  const scores = [];
  for (const r of last7) scores.push((await scoreForRecord(r)).score);
  scores.sort((a, b) => b - a);
  const top = scores.slice(0, Math.min(5, scores.length));
  if (!top.length) return 99;
  const avg = top.reduce((s, x) => s + x, 0) / top.length;
  return Math.max(99, Math.ceil(avg));
}

// Steps-remaining helper for parallel-category logic.
function _stepsForUnlocking(unlocked, targetId) {
  // Group locked items per pillar in chain order.
  const byPillar = new Map();
  for (const q of QUESTIONS) {
    if (q.pillar === 'prerequisite') continue;
    if (!byPillar.has(q.pillar)) byPillar.set(q.pillar, []);
    byPillar.get(q.pillar).push(q);
  }
  if (targetId) {
    const target = QUESTIONS.find((q) => q.id === targetId);
    if (!target || target.pillar === 'prerequisite' || unlocked.has(targetId)) return 0;
    const items = byPillar.get(target.pillar) || [];
    const targetIdx = items.findIndex((q) => q.id === targetId);
    let firstLockedIdx = items.findIndex((q) => !unlocked.has(q.id));
    if (firstLockedIdx < 0) return 0;
    return Math.max(0, targetIdx - firstLockedIdx + 1);
  }
  // No specific target: longest locked chain across categories.
  let max = 0;
  for (const items of byPillar.values()) {
    const locked = items.filter((q) => !unlocked.has(q.id)).length;
    if (locked > max) max = locked;
  }
  return max;
}

// Project days until the user's overall-score % reaches a target percentage.
// Slider-driven (default 75). Linear regression over last 30 days of overallScorePct.
async function _projectScorePctAtDate(referenceISO, targetPct) {
  const all = await getAllDays();
  const refDate = new Date(referenceISO + 'T00:00:00');
  const refStart = new Date(refDate); refStart.setDate(refStart.getDate() - 29);
  const refStartISO = refStart.toISOString().slice(0, 10);
  const window = all.filter((r) => r.date >= refStartISO && r.date <= referenceISO);
  if (window.length < 3) return { fastestDays: null, currentDays: null, currentAvg: null };
  const pcts = window.map((r) => (r.overallScorePct != null ? r.overallScorePct : 0));
  const currentAvg = pcts.reduce((s, x) => s + x, 0) / pcts.length;
  if (currentAvg >= targetPct) return { fastestDays: 0, currentDays: 0, currentAvg };
  // Linear regression
  const xs = pcts.map((_, i) => i);
  const meanX = xs.reduce((s, x) => s + x, 0) / xs.length;
  let num = 0, denom = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - meanX) * (pcts[i] - currentAvg);
    denom += (xs[i] - meanX) ** 2;
  }
  const slope = denom > 0 ? num / denom : 0;
  const currentDays = slope > 0 ? Math.ceil((targetPct - currentAvg) / slope) : Infinity;
  // Fastest: pretend every future day hits 150% (the cap).
  const maxPct = 150;
  const fastestDays = currentAvg < maxPct ? Math.ceil(30 * (targetPct - currentAvg) / (maxPct - currentAvg)) : Infinity;
  return { fastestDays, currentDays, currentAvg };
}

async function projectUnlockTimes() {
  const today = todayISO();
  const targetPct = (await getSetting('completionTargetPct')) || 75;
  const now = await _projectScorePctAtDate(today, targetPct);
  if (now.fastestDays === 0) {
    return { fastestText: 'Already there', currentText: 'Already there', compareHtml: '', target: targetPct };
  }
  if (now.fastestDays == null) {
    return { fastestText: '—', currentText: '—', compareHtml: '<div class="proj-line muted">Need at least 3 days of data.</div>', target: targetPct };
  }
  let compareHtml = '';
  try {
    const ref = new Date(today + 'T00:00:00'); ref.setDate(ref.getDate() - 7);
    const refISO = ref.toISOString().slice(0, 10);
    const past = await _projectScorePctAtDate(refISO, targetPct);
    const fmtChange = (now, then) => {
      if (now == null || then == null || !isFinite(now) || !isFinite(then)) return 'Not enough data.';
      const diff = Math.round(now - (then - 7));
      if (diff === 0) return 'Same as last week.';
      const days = Math.abs(diff);
      const word = days === 1 ? 'day' : 'days';
      return diff < 0 ? `${days} ${word} sooner than last week.` : `${days} ${word} later than last week.`;
    };
    compareHtml = `
      <div class="proj-line"><span class="proj-label">Fastest pace:</span> ${fmtChange(now.fastestDays, past?.fastestDays)}</div>
      <div class="proj-line"><span class="proj-label">Your pace:</span> ${fmtChange(now.currentDays, past?.currentDays)}</div>
    `;
  } catch (_) {}
  const fastestText = isFinite(now.fastestDays) ? addDaysFmt(now.fastestDays) : '—';
  const currentText = isFinite(now.currentDays) ? addDaysFmt(now.currentDays) : '—';
  return { fastestText, currentText, compareHtml, target: targetPct };
}

function ymdShort(days) {
  const d = Math.max(0, Math.round(days));
  if (d === 0) return '0d';
  const y = Math.floor(d / 365);
  const rem = d - y * 365;
  const m = Math.floor(rem / 30);
  const dd = rem - m * 30;
  const parts = [];
  if (y) parts.push(y + 'y');
  if (m) parts.push(m + 'mo');
  if (dd || !parts.length) parts.push(dd + 'd');
  return parts.join(' ');
}

function addDaysFmt(days) {
  if (!days || days <= 0 || !isFinite(days)) return '—';
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function daysToYMD(days) {
  if (!days || days <= 0) return '0d';
  const y = Math.floor(days / 365);
  const rem1 = days - y * 365;
  const m = Math.floor(rem1 / 30);
  const d = rem1 - m * 30;
  const parts = [];
  if (y >= 1) parts.push(y + 'y');
  if (m >= 1) parts.push(m + 'mo');
  if (d >= 1 || parts.length === 0) parts.push(d + 'd');
  return parts.join(' ');
}

// Is the current local time within the user's waking window?
async function isAwakeNow() {
  const wake = (await getSetting('wakeTime')) || '05:00';
  const wind = winddownFromWake(wake);
  const [wh, wm] = wake.split(':').map(Number);
  const [dh, dm] = wind.split(':').map(Number);
  const now = new Date();
  const minsNow = now.getHours() * 60 + now.getMinutes();
  const wakeMin = wh * 60 + wm;
  let windMin = dh * 60 + dm;
  // wake → wind always 14h forward
  if (windMin <= wakeMin) windMin += 24 * 60;
  let nowAdj = minsNow;
  if (nowAdj < wakeMin) nowAdj += 24 * 60;
  return nowAdj >= wakeMin && nowAdj < windMin;
}

function fitMomentumText(card) {
  requestAnimationFrame(() => {
    const valEl = card.querySelector('.mom-value');
    const valWrap = card.querySelector('.mom-value-wrap');
    if (!valEl || !valWrap) return;
    const targetW = (valWrap.clientWidth || 1) * 0.75;
    valEl.style.fontSize = '180px';
    const ratio = targetW / Math.max(1, valEl.scrollWidth);
    valEl.style.fontSize = (180 * ratio).toFixed(1) + 'px';
  });
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function renderTodayView(container) {
  const date = todayISO();
  let record = await getOrInitDay(date);

  if (!record.createdAt) {
    const yest = await getYesterdayRecord();
    if (yest && yest.sliders) {
      record.sliders = { ...yest.sliders };
      delete record.sliders.oura;
    }
    try {
      const loc = await getSetting('location');
      if (loc && loc.lat != null) {
        record.weather = await fetchWeather(loc.lat, loc.lon);
      }
    } catch (_) { /* ignore */ }
    await saveDay(record);
  }

  container.innerHTML = '';
  const header = document.createElement('div');
  header.className = 'view-header';
  const niceDate = new Date(date + 'T12:00:00').toLocaleDateString(undefined, {
    weekday: 'long', month: 'long', day: 'numeric',
  });
  header.innerHTML = `
    <div>
      <div class="view-title">Today</div>
      <div class="view-sub">${niceDate}</div>
    </div>
  `;
  container.appendChild(header);

  const editor = await renderDayEditor(record, {
    onChange: async (rec) => {
      await saveDay(rec);
      editor.element.dispatchEvent(new Event('record-saved'));
    },
  });
  container.appendChild(editor.element);
}
