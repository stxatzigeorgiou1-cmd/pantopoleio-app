/* global ZXing, Tesseract, idb, APP_CONFIG */

const $ = (id) => document.getElementById(id);

const state = {
  mode: null, // 'barcode' | 'date'
  stream: null,
  reader: null,
  db: null,
};

function setStatus(msg) {
  $('status').innerHTML = msg || '';
}

function setScanHint(msg) {
  $('scanHint').textContent = msg || '';
}

function daysUntil(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = d.getTime() - today.getTime();
  return Math.floor(diff / (24 * 3600 * 1000));
}

function lastDayOfMonth(year, month1to12) {
  return new Date(year, month1to12, 0).getDate();
}

function pad2(n){return String(n).padStart(2,'0');}

function parseExpiry(raw) {
  // Returns {isoDate: 'YYYY-MM-DD', precision: 'DAY'|'MONTH', note?:string}
  if (!raw) return null;
  let s = raw.trim();

  // Normalize separators
  s = s.replace(/\s+/g,' ');
  s = s.replace(/[.,-]/g,'/');

  // Extract likely date tokens
  // Prefer DD/MM/YYYY
  const ddmmyyyy = s.match(/(\b\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/);
  if (ddmmyyyy) {
    let dd = parseInt(ddmmyyyy[1],10);
    let mm = parseInt(ddmmyyyy[2],10);
    let yy = parseInt(ddmmyyyy[3],10);
    if (yy < 100) yy += 2000;
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      const iso = `${yy}-${pad2(mm)}-${pad2(dd)}`;
      return { isoDate: iso, precision: 'DAY' };
    }
  }

  // YYYY/MM/DD
  const yyyymmdd = s.match(/(\b\d{4})\/(\d{1,2})\/(\d{1,2})\b/);
  if (yyyymmdd) {
    let yy = parseInt(yyyymmdd[1],10);
    let mm = parseInt(yyyymmdd[2],10);
    let dd = parseInt(yyyymmdd[3],10);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      const iso = `${yy}-${pad2(mm)}-${pad2(dd)}`;
      return { isoDate: iso, precision: 'DAY' };
    }
  }

  // MM/YYYY or MM/YY (month/year only)
  const mmyyyy = s.match(/(\b\d{1,2})\/(\d{2,4})\b/);
  if (mmyyyy) {
    let mm = parseInt(mmyyyy[1],10);
    let yy = parseInt(mmyyyy[2],10);
    if (yy < 100) yy += 2000;
    if (mm >= 1 && mm <= 12) {
      const dd = lastDayOfMonth(yy, mm);
      const iso = `${yy}-${pad2(mm)}-${pad2(dd)}`;
      return { isoDate: iso, precision: 'MONTH' };
    }
  }

  return null;
}

async function initDb() {
  state.db = await idb.openDB('pantry_pwa_db', 1, {
    upgrade(db) {
      const store = db.createObjectStore('entries', { keyPath: 'id' });
      store.createIndex('createdAt', 'createdAt');
      store.createIndex('expiryIso', 'expiryIso');
      db.createObjectStore('syncQueue', { keyPath: 'id' });
    }
  });
}

function uuid() {
  return (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  }));
}

function updateNetPill() {
  const online = navigator.onLine;
  const pill = $('netPill');
  pill.textContent = online ? 'online' : 'offline';
  pill.classList.toggle('online', online);
}

async function renderList() {
  const filter = $('filter').value;
  const entries = await state.db.getAll('entries');
  entries.sort((a,b)=> (a.expiryIso.localeCompare(b.expiryIso)) || (b.createdAt - a.createdAt));

  const now = new Date();
  const todayIso = `${now.getFullYear()}-${pad2(now.getMonth()+1)}-${pad2(now.getDate())}`;

  const filtered = entries.filter(e => {
    const du = daysUntil(e.expiryIso);
    if (filter === 'exp7') return du <= (APP_CONFIG?.EXP_7_DAYS ?? 7) && du >= 0;
    if (filter === 'exp30') return du <= (APP_CONFIG?.EXP_30_DAYS ?? 30) && du >= 0;
    if (filter === 'expired') return e.expiryIso < todayIso;
    return true;
  });

  const tbody = $('rows');
  tbody.innerHTML = '';

  for (const e of filtered) {
    const du = daysUntil(e.expiryIso);
    let tagClass = 'ok';
    let tagText = 'OK';
    if (du < 0) { tagClass = 'danger'; tagText = 'ΛΗΓΜΕΝΟ'; }
    else if (du <= (APP_CONFIG?.EXP_7_DAYS ?? 7)) { tagClass = 'danger'; tagText = `≤${APP_CONFIG?.EXP_7_DAYS ?? 7}ημ`; }
    else if (du <= (APP_CONFIG?.EXP_30_DAYS ?? 30)) { tagClass = 'warn'; tagText = `≤${APP_CONFIG?.EXP_30_DAYS ?? 30}ημ`; }

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(e.barcode)}</td>
      <td>${escapeHtml(e.productName || '')}</td>
      <td>${escapeHtml(e.expiryIso)} <span class="tag">${e.precision}</span></td>
      <td>${e.qty}</td>
      <td>${escapeHtml(e.category || '')}</td>
      <td>${escapeHtml(e.supplier || '')}</td>
      <td><span class="tag ${tagClass}">${tagText}</span> ${e.synced ? '' : '<span class="tag">pending</span>'}</td>
    `;
    tbody.appendChild(tr);
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

async function startCamera() {
  if (state.stream) return;
  const constraints = { video: { facingMode: 'environment' }, audio: false };
  state.stream = await navigator.mediaDevices.getUserMedia(constraints);
  $('video').srcObject = state.stream;
  await $('video').play();
}

async function stopCamera() {
  if (state.reader) {
    try { state.reader.reset(); } catch {}
    state.reader = null;
  }
  if (state.stream) {
    state.stream.getTracks().forEach(t => t.stop());
    state.stream = null;
  }
  $('video').srcObject = null;
  setScanHint('');
  state.mode = null;
}

async function scanBarcodeOnce() {
  await startCamera();
  state.mode = 'barcode';
  setScanHint('Σκανάρεις barcode...');

  const codeReader = new ZXing.BrowserMultiFormatReader();
  state.reader = codeReader;

  return new Promise((resolve, reject) => {
    codeReader.decodeFromVideoDevice(null, 'video', (result, err) => {
      if (result) {
        resolve(result.getText());
      }
    }).catch(reject);
  });
}

async function captureCanvasFrame() {
  const video = $('video');
  const canvas = $('canvas');
  const w = video.videoWidth;
  const h = video.videoHeight;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0, w, h);
  return canvas;
}

async function ocrDateOnce() {
  await startCamera();
  state.mode = 'date';
  setScanHint('Στόχευσε την ημερομηνία και πάτα ξανά OCR αν χρειαστεί (παίρνει 2–5s).');

  const canvas = await captureCanvasFrame();
  const dataUrl = canvas.toDataURL('image/png');

  const worker = await Tesseract.createWorker('eng');
  try {
    await worker.setParameters({
      tessedit_char_whitelist: '0123456789./- ',
    });
    const { data } = await worker.recognize(dataUrl);
    const text = (data.text || '').trim();
    return text;
  } finally {
    await worker.terminate();
  }
}

async function saveEntry() {
  const barcode = $('barcode').value.trim();
  const productName = $('productName').value.trim();
  const category = $('category').value.trim();
  const supplier = $('supplier').value.trim();
  const expiryRaw = $('expiry').value.trim();
  const qty = parseInt($('qty').value, 10);
  const note = $('note').value.trim();

  if (!barcode) { setStatus('❗ Βάλε barcode.'); return; }
  if (!expiryRaw) { setStatus('❗ Βάλε ημερομηνία λήξης (ή OCR).'); return; }
  if (!Number.isFinite(qty) || qty <= 0) { setStatus('❗ Ποσότητα > 0.'); return; }

  const parsed = parseExpiry(expiryRaw);
  if (!parsed) {
    setStatus('❗ Δεν κατάλαβα την ημερομηνία. Δοκίμασε π.χ. 14/02/2026 ή 02/2026');
    return;
  }

  const entry = {
    id: uuid(),
    createdAt: Date.now(),
    barcode,
    productName,
    category,
    supplier,
    expiryIso: parsed.isoDate,
    precision: parsed.precision,
    qty,
    note,
    synced: false
  };

  await state.db.put('entries', entry);
  await state.db.put('syncQueue', entry);

  $('expiryHint').textContent = parsed.precision === 'MONTH'
    ? 'Μόνο μήνας/έτος → αποθηκεύτηκε σαν τελευταία μέρα του μήνα.'
    : '';

  setStatus(`✅ Αποθηκεύτηκε offline. <strong>${barcode}</strong> λήξη <strong>${entry.expiryIso}</strong>`);
  await renderList();

  // Try background sync
  if (navigator.onLine) {
    syncNow().catch(()=>{});
  }
}

function clearForm() {
  $('barcode').value='';
  $('productName').value='';
  $('category').value='';
  $('supplier').value='';
  $('expiry').value='';
  $('qty').value='1';
  $('note').value='';
  $('expiryHint').textContent='';
  setStatus('');
}

async function supabaseInsert(entry) {
  const url = (APP_CONFIG?.SUPABASE_URL || '').trim();
  const key = (APP_CONFIG?.SUPABASE_ANON_KEY || '').trim();
  if (!url || !key) return { skipped: true };

  const endpoint = `${url.replace(/\/$/,'')}/rest/v1/expiry_entries`;

  const payload = {
    barcode: entry.barcode,
    product_name: entry.productName || null,
    category: entry.category || null,
    supplier: entry.supplier || null,
    expiry_date: entry.expiryIso,
    expiry_precision: entry.precision,
    qty: entry.qty,
    note: entry.note || null,
  };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'apikey': key,
      'Authorization': `Bearer ${key}`,
      'Content-Type': 'application/json',
      'Prefer': 'return=minimal'
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const t = await res.text().catch(()=> '');
    throw new Error(`Supabase insert failed: ${res.status} ${t}`);
  }
  return { ok: true };
}

async function syncNow() {
  if (!navigator.onLine) {
    setStatus('ℹ️ Είσαι offline. Το sync θα γίνει όταν έχεις internet.');
    return;
  }

  const queued = await state.db.getAll('syncQueue');
  if (!queued.length) {
    setStatus('✅ Δεν υπάρχουν εκκρεμότητες για sync.');
    return;
  }

  setStatus(`⏳ Sync... (${queued.length} καταχωρήσεις)`);

  let okCount = 0;
  let failCount = 0;

  for (const item of queued) {
    try {
      const r = await supabaseInsert(item);
      if (r?.skipped) {
        // No config
        failCount++;
        continue;
      }
      item.synced = true;
      await state.db.put('entries', item);
      await state.db.delete('syncQueue', item.id);
      okCount++;
    } catch (e) {
      console.error(e);
      failCount++;
    }
  }

  await renderList();

  if ((APP_CONFIG?.SUPABASE_URL || '').trim() === '') {
    setStatus('ℹ️ Το sync δεν έγινε γιατί δεν έχεις ρυθμίσει Supabase (δες config.js).');
  } else {
    setStatus(`✅ Sync ολοκληρώθηκε. OK: ${okCount}, Fail: ${failCount}`);
  }
}

async function registerSw() {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('./sw.js');
    } catch (e) {
      console.warn('SW register failed', e);
    }
  }
}

function wireUI() {
  $('btnSave').addEventListener('click', saveEntry);
  $('btnClear').addEventListener('click', clearForm);
  $('filter').addEventListener('change', renderList);
  $('btnSync').addEventListener('click', () => syncNow().catch(console.error));
  $('btnStop').addEventListener('click', () => stopCamera().catch(console.error));

  $('btnScanBarcode').addEventListener('click', async () => {
    try {
      const code = await scanBarcodeOnce();
      $('barcode').value = code;
      setStatus(`✅ Barcode: <strong>${escapeHtml(code)}</strong>`);
      await stopCamera();
    } catch (e) {
      console.error(e);
      setStatus('❗ Αποτυχία σκαναρίσματος barcode.');
    }
  });

  $('btnScanDate').addEventListener('click', async () => {
    try {
      await startCamera();
      setStatus('⏳ OCR...');
      const raw = await ocrDateOnce();
      const parsed = parseExpiry(raw);
      $('expiry').value = parsed ? (parsed.precision === 'MONTH' ? raw : parsed.isoDate.split('-').reverse().join('/')) : raw;
      $('expiryHint').textContent = parsed
        ? (parsed.precision === 'MONTH' ? 'Μόνο μήνας/έτος → θα αποθηκευτεί σαν τελευταία μέρα του μήνα.' : 'OK')
        : 'Δεν είμαι σίγουρο. Διόρθωσε χειροκίνητα.';
      setStatus(`OCR αποτέλεσμα: <strong>${escapeHtml(raw || '(κενό)')}</strong>`);
    } catch (e) {
      console.error(e);
      setStatus('❗ OCR απέτυχε.');
    }
  });
}

(async function main() {
  updateNetPill();
  window.addEventListener('online', () => { updateNetPill(); syncNow().catch(()=>{}); });
  window.addEventListener('offline', updateNetPill);

  await initDb();
  await renderList();
  wireUI();
  await registerSw();

  setStatus('Έτοιμο. Tip: στο Android/Chrome πάτα ⋮ → «Προσθήκη στην αρχική οθόνη».');
})();
