// app.js - Thư viện số (tối ưu hiệu năng tải trang, bộ nhớ và trình đọc PDF)

const $ = id => document.getElementById(id);
const bookListEl = $('bookList'), recentListEl = $('recentList'), recentSection = $('recentSection');
const searchInput = $('searchInput'), filterSubject = $('filterSubject'),
      filterYear = $('filterYear'), filterType = $('filterType');
const themeToggle = $('themeToggle'), pdfModal = $('pdfModal'),
      pdfClose = $('pdfClose'), mainTitle = $('mainTitle');

const PDFJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105';
const GAME_SCRIPT = 'game.js?v=20261213';

let books = [];
const bookMap = new Map();
let view = 'home';
let cat = null;            // id danh mục đang chọn (null = tất cả)
let catTree = [];
const catMap = {};
const catCountMap = {};
const filterAudience = $('filterAudience'), filterFormat = $('filterFormat');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function debounce(fn, delay = 120) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

// ---------- Lazy script loader ----------
const scriptPromises = new Map();
function loadScript(src) {
  if (scriptPromises.has(src)) return scriptPromises.get(src);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      scriptPromises.delete(src);
      reject(new Error(`Failed to load ${src}`));
    };
    document.head.appendChild(s);
  });
  scriptPromises.set(src, p);
  return p;
}

async function ensurePdfJs() {
  if (!window.pdfjsLib) {
    await loadScript(`${PDFJS_CDN}/pdf.min.js`);
  }
  if (window.pdfjsLib && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN}/pdf.worker.min.js`;
  }
}

async function ensureGameJs() {
  if (!window.initAIGame) {
    await loadScript(GAME_SCRIPT);
  }
}

// ---------- Theme ----------
function setTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  localStorage.setItem('theme', t);
  themeToggle.textContent = t === 'dark' ? '☀️' : '🌙';
}
setTheme(localStorage.getItem('theme') || 'light');
themeToggle.addEventListener('click', () =>
  setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'));

// ---------- Lịch sử xem ----------
const getHistory = () => {
  try { return JSON.parse(localStorage.getItem('history') || '[]'); }
  catch { return []; }
};
function addHistory(id) {
  const h = getHistory().filter(x => x !== id);
  h.unshift(id);
  localStorage.setItem('history', JSON.stringify(h.slice(0, 12)));
}

// ---------- Fallback PDF Cover Lazy Loader (chỉ dùng khi thiếu ảnh cover tĩnh) ----------
const coverCache = {};
const coverObserver = new IntersectionObserver(entries => {
  entries.forEach(en => {
    if (!en.isIntersecting) return;
    coverObserver.unobserve(en.target);
    const cv = en.target;
    const url = cv.dataset.pdf;
    if (!url) return;
    if (coverCache[url]) { drawCoverFromDataURL(cv, coverCache[url]); return; }
    renderCoverPage(cv, url);
  });
}, { rootMargin: '250px 0px' });

async function renderCoverPage(cv, url) {
  let pdf = null;
  try {
    await ensurePdfJs();
    pdf = await pdfjsLib.getDocument({ url, rangeChunkSize: 65536, disableAutoFetch: true }).promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const W = cv.clientWidth || 180;
    const scale = W / viewport.width;
    const vp = page.getViewport({ scale });
    cv.width = vp.width;
    cv.height = vp.height;
    cv.style.width = '100%';
    cv.style.height = '100%';
    cv.style.objectFit = 'cover';
    cv.classList.remove('cover-loading');
    await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    coverCache[url] = cv.toDataURL('image/jpeg', 0.8);
  } catch (e) {
    cv.classList.remove('cover-loading');
    cv.classList.add('cover-error');
    const ctx = cv.getContext('2d');
    cv.width = 180; cv.height = 240;
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--soft') || '#f0f0f0';
    ctx.fillRect(0, 0, 180, 240);
    ctx.font = '64px serif';
    ctx.textAlign = 'center';
    ctx.fillText('📘', 90, 140);
  } finally {
    if (pdf) pdf.destroy().catch(() => {});
  }
}

function drawCoverFromDataURL(cv, dataURL) {
  const img = new Image();
  img.onload = () => {
    cv.width = img.width; cv.height = img.height;
    cv.style.width = '100%'; cv.style.height = '100%';
    cv.classList.remove('cover-loading');
    cv.getContext('2d').drawImage(img, 0, 0);
  };
  img.src = dataURL;
}

// ---------- Render ----------
function cardHTML(b) {
  const thumb = b.cover
    ? `<div class="thumb is-loading">
        <img class="cover-img is-loading" src="${esc(b.cover)}" data-pdf="${esc(b.file)}" alt="${esc(b.title)}" loading="lazy" decoding="async" />
        <span class="badge">${esc(b.year)}</span>
      </div>`
    : `<div class="thumb">
        <canvas class="cover-canvas cover-loading" data-pdf="${esc(b.file)}"></canvas>
        <span class="badge">${esc(b.year)}</span>
      </div>`;
  return `
    <article class="card" data-id="${esc(b.id)}">
      ${thumb}
      <h3>${esc(b.title)}</h3>
      <span class="tag">${esc(b.subject)}</span>
    </article>`;
}

function attachListHandlers(el) {
  el.addEventListener('click', e => {
    const card = e.target.closest('.card');
    if (!card) return;
    const b = bookMap.get(card.dataset.id);
    if (b) openPDF(b);
  });

  el.addEventListener('load', e => {
    const img = e.target;
    if (!img.classList || !img.classList.contains('cover-img')) return;
    img.classList.remove('is-loading');
    if (img.parentElement) img.parentElement.classList.remove('is-loading');
  }, true);

  el.addEventListener('error', e => {
    const img = e.target;
    if (!img.classList || !img.classList.contains('cover-img')) return;
    const thumb = img.parentElement;
    if (!thumb) return;
    thumb.classList.remove('is-loading');
    const cv = document.createElement('canvas');
    cv.className = 'cover-canvas cover-loading';
    cv.dataset.pdf = img.dataset.pdf || '';
    img.replaceWith(cv);
    coverObserver.observe(cv);
  }, true);
}

attachListHandlers(bookListEl);
attachListHandlers(recentListEl);

function renderInto(el, list, groupBySubject = false) {
  if (list.length === 0) {
    el.innerHTML = '<p class="empty">Không tìm thấy tài liệu.</p>';
    return;
  }

  if (groupBySubject) {
    const groups = Object.create(null);
    for (const b of list) {
      (groups[b.subject] || (groups[b.subject] = [])).push(b);
    }

    let html = '';
    for (const [subj, items] of Object.entries(groups)) {
      html += `<div class="group-section"><h3 class="group-title">${esc(subj)}</h3><div class="card-row">${items.map(cardHTML).join('')}</div></div>`;
    }
    el.innerHTML = html;
  } else {
    el.innerHTML = list.map(cardHTML).join('');
  }

  el.querySelectorAll('.cover-img').forEach(img => {
    if (img.complete && img.naturalWidth > 0) {
      img.classList.remove('is-loading');
      if (img.parentElement) img.parentElement.classList.remove('is-loading');
    }
  });
  el.querySelectorAll('.cover-canvas').forEach(cv => coverObserver.observe(cv));
}

// ---------- Danh mục ----------
function indexCats(nodes, parent) {
  nodes.forEach(n => {
    catMap[n.id] = { ...n, parent };
    if (n.children) indexCats(n.children, n.id);
  });
}
function computeCatCounts() {
  for (const key of Object.keys(catCountMap)) delete catCountMap[key];
  for (const b of books) {
    for (let id = b.category; id && catMap[id]; id = catMap[id].parent) {
      catCountMap[id] = (catCountMap[id] || 0) + 1;
    }
  }
}
function catIds(id) {
  const s = new Set();
  if (!catMap[id]) return s;
  (function walk(n) { s.add(n.id); (n.children || []).forEach(walk); })(catMap[id]);
  return s;
}
function treeHTML(nodes, top) {
  return nodes.map(n => {
    const has = n.children && n.children.length;
    const count = catCountMap[n.id] || 0;
    return `<div class="cat-node${top ? ' cat-top' : ''}" data-id="${esc(n.id)}">
      <div class="cat-row" data-id="${esc(n.id)}">
        <span class="cat-caret">${has ? '▸' : ''}</span>
        <span class="cat-name">${esc(n.name)}</span>
        <span class="cat-count">${count || ''}</span>
      </div>
      ${has ? `<div class="cat-children">${treeHTML(n.children, false)}</div>` : ''}
    </div>`;
  }).join('');
}
function markTree() {
  document.querySelectorAll('.cat-row').forEach(r => r.classList.toggle('active', r.dataset.id === cat));
  if (cat && catMap[cat]) {
    for (let p = catMap[cat].parent; p; p = catMap[p].parent) {
      const node = document.querySelector(`.cat-node[data-id="${p}"]`);
      if (node) node.classList.add('open');
    }
  }
}
function renderTree() {
  computeCatCounts();
  $('catTree').innerHTML = treeHTML(catTree, true);
  markTree();
}
$('catTree').addEventListener('click', e => {
  const row = e.target.closest('.cat-row');
  if (!row) return;
  const node = row.parentElement;
  const id = row.dataset.id;
  if (node.querySelector(':scope > .cat-children')) node.classList.toggle('open');
  cat = id;
  view = 'library';
  document.querySelectorAll('.nav-link').forEach(x => x.classList.toggle('active', x.dataset.view === 'library'));
  markTree();
  applyFilters();
});

function getRecentBooks() {
  return getHistory().map(id => bookMap.get(id)).filter(Boolean);
}

function updateRecentUI(q = searchInput.value.trim()) {
  const recent = getRecentBooks();
  const showRecent = recent.length && (view === 'home' || view === 'recent') && !q && !cat;
  recentSection.classList.toggle('hidden', !showRecent);
  if (showRecent) renderInto(recentListEl, recent, false);
  return recent;
}

function applyFilters() {
  const q = searchInput.value.trim().toLowerCase();
  const ids = cat ? catIds(cat) : null;
  const subjVal = filterSubject.value;
  const yearVal = filterYear.value;
  const typeVal = filterType.value;
  const audVal = filterAudience.value;
  const fmtVal = filterFormat.value;

  const gameSection = $('gameSection');
  const mainSection = $('mainSection');
  const searchbar = document.querySelector('.searchbar');

  if (view === 'game') {
    if (recentSection) recentSection.classList.add('hidden');
    if (mainSection) mainSection.classList.add('hidden');
    if (searchbar) searchbar.classList.add('hidden');
    if (gameSection) gameSection.classList.remove('hidden');
    ensureGameJs().then(() => { if (window.initAIGame) window.initAIGame(); }).catch(console.error);
    return;
  }

  if (gameSection) gameSection.classList.add('hidden');
  if (searchbar) searchbar.classList.remove('hidden');
  if (mainSection) mainSection.classList.remove('hidden');

  const recent = updateRecentUI(q);

  if (view === 'recent') {
    mainTitle.textContent = 'Đã xem gần đây';
    renderInto(bookListEl, recent, false);
    return;
  }

  const list = books.filter(b =>
    (!q || b._search.includes(q)) &&
    (!ids || ids.has(b.category)) &&
    (!subjVal || b.subject === subjVal) &&
    (!yearVal || b._yearStr === yearVal) &&
    (!typeVal || b.type === typeVal) &&
    (!audVal || b.audience === audVal) &&
    (!fmtVal || b.format === fmtVal));

  mainTitle.textContent = q ? `Kết quả cho “${searchInput.value}”` : cat && catMap[cat] ? catMap[cat].name : 'Tất cả tài liệu';
  const shouldGroup = !q && !cat && !subjVal;
  renderInto(bookListEl, list, shouldGroup);
}

window.openGameView = function() {
  document.querySelectorAll('.nav-link').forEach(x => x.classList.remove('active'));
  const link = document.querySelector('.nav-link[data-view="game"]');
  if (link) link.classList.add('active');
  view = 'game';
  cat = null;
  markTree();
  applyFilters();
  closeMobileSidebar();
};

function fillSelect(sel, values) {
  const opts = [...new Set(values)].sort().map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  sel.insertAdjacentHTML('beforeend', opts);
}

// ---------- Mobile Drawer Menu ----------
const menuToggle = $('menuToggle');
const sidebar = $('sidebar');
const sidebarClose = $('sidebarClose');
const sidebarBackdrop = $('sidebarBackdrop');

function closeMobileSidebar() {
  if (sidebar) sidebar.classList.remove('open');
  if (sidebarBackdrop) sidebarBackdrop.classList.add('hidden');
}
function openMobileSidebar() {
  if (sidebar) sidebar.classList.add('open');
  if (sidebarBackdrop) sidebarBackdrop.classList.remove('hidden');
}

if (menuToggle) menuToggle.addEventListener('click', openMobileSidebar);
if (sidebarClose) sidebarClose.addEventListener('click', closeMobileSidebar);
if (sidebarBackdrop) sidebarBackdrop.addEventListener('click', closeMobileSidebar);

// ---------- Sidebar ----------
document.querySelectorAll('.nav-link').forEach(a =>
  a.addEventListener('click', e => {
    e.preventDefault();
    document.querySelectorAll('.nav-link').forEach(x => x.classList.remove('active'));
    a.classList.add('active');
    view = a.dataset.view;
    if (['home', 'library', 'recent', 'game'].includes(view)) { cat = null; markTree(); }

    applyFilters();
    closeMobileSidebar();
  }));
$('btnContribute').addEventListener('click', () =>
  alert('Bạn có thể gửi tài liệu qua Google Form hoặc Pull Request (sẽ cập nhật link sau).'));

searchInput.addEventListener('input', debounce(applyFilters, 120));
[filterSubject, filterYear, filterType, filterAudience, filterFormat].forEach(el => el.addEventListener('change', applyFilters));

// ---------- PDF Reader ----------
let readerToken = 0, pageObserver = null, thumbObserver = null, readerUrl = '';
let currentPdfDoc = null, currentPdfUrl = '', pageCanvases = [];
let readerZoom = Number(localStorage.getItem('readerZoom')) || 1;

function destroyCurrentPdf() {
  if (currentPdfDoc) {
    currentPdfDoc.destroy().catch(() => {});
    currentPdfDoc = null;
  }
  currentPdfUrl = '';
}

function buildThumbs(pdf, base, token) {
  const box = $('thumbs');
  box.innerHTML = '';
  if (thumbObserver) thumbObserver.disconnect();
  const W = 110, dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const thumbH = Math.round(W * base.height / base.width);

  thumbObserver = new IntersectionObserver(entries => entries.forEach(async en => {
    if (!en.isIntersecting) return;
    thumbObserver.unobserve(en.target);
    const page = await pdf.getPage(Number(en.target.dataset.page));
    if (token !== readerToken) return;
    const b = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: (W * dpr) / b.width });
    const cv = en.target.querySelector('canvas');
    cv.width = vp.width;
    cv.height = vp.height;
    await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
  }), { root: box, rootMargin: '250px 0px' });

  const frag = document.createDocumentFragment();
  for (let i = 1; i <= pdf.numPages; i++) {
    const item = document.createElement('div');
    item.className = 'thumb-item';
    item.dataset.page = i;
    const cv = document.createElement('canvas');
    cv.width = 1; cv.height = 1;
    cv.style.width = W + 'px'; cv.style.height = thumbH + 'px';
    const label = document.createElement('span');
    label.textContent = i;
    item.append(cv, label);
    frag.appendChild(item);
    thumbObserver.observe(item);
  }
  box.appendChild(frag);
}

$('thumbs').addEventListener('click', e => {
  const item = e.target.closest('.thumb-item');
  if (!item) return;
  const pageNum = Number(item.dataset.page);
  const target = pageCanvases[pageNum - 1];
  if (target) $('pdfPages').scrollTo({ top: target.offsetTop - 12, behavior: 'smooth' });
});

let scrollTick = false;
function updateActiveThumb() {
  if (!pageCanvases.length) return;
  const box = $('pdfPages');
  const y = box.scrollTop + box.clientHeight / 3;
  let lo = 0, hi = pageCanvases.length - 1, cur = 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pageCanvases[mid].offsetTop <= y) {
      cur = mid + 1;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const th = $('thumbs');
  const prev = th.querySelector('.thumb-item.active');
  const item = th.querySelector(`.thumb-item[data-page="${cur}"]`);
  if (prev === item) return;
  if (prev) prev.classList.remove('active');
  if (item) {
    item.classList.add('active');
    if (item.offsetTop < th.scrollTop || item.offsetTop + item.offsetHeight > th.scrollTop + th.clientHeight)
      th.scrollTop = item.offsetTop - th.clientHeight / 2;
  }
}

$('pdfPages').addEventListener('scroll', () => {
  if (scrollTick) return;
  scrollTick = true;
  requestAnimationFrame(() => { scrollTick = false; updateActiveThumb(); });
}, { passive: true });

function fillSummary(b) {
  const row = (k, v) => `<div class="meta-row"><span>${k}</span><span>${esc(v)}</span></div>`;
  $('summaryPanel').innerHTML = `
    <h3>${esc(b.title)}</h3>
    <h4>Bản tóm tắt</h4>
    ${b.summary ? `<p>${esc(b.summary)}</p>` : '<p class="no-summary">Chưa có bản tóm tắt cho tài liệu này.</p>'}
    <h4>Thông tin</h4>
    ${row('Tác giả', b.author)}${row('Môn', b.subject)}${row('Năm', b.year)}${row('Loại', b.type)}${row('Giấy phép', b.license)}
    ${(b.tags || []).length ? `<h4>Từ khóa</h4><div class="tags">${b.tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}`;
}

async function renderPDF(url, keepRatio) {
  const token = ++readerToken;
  readerUrl = url;
  const box = $('pdfPages');
  const ratio = keepRatio && box.scrollHeight ? box.scrollTop / box.scrollHeight : 0;

  if (!keepRatio || currentPdfUrl !== url) {
    box.innerHTML = '<p class="pdf-msg">Đang tải tài liệu…</p>';
  }

  try {
    await ensurePdfJs();
    if (token !== readerToken) return;

    let pdf = currentPdfDoc;
    if (!pdf || currentPdfUrl !== url) {
      destroyCurrentPdf();
      pdf = await pdfjsLib.getDocument({
        url,
        rangeChunkSize: 65536,
        disableAutoFetch: true,
        disableStream: false
      }).promise;
      if (token !== readerToken) {
        pdf.destroy().catch(() => {});
        return;
      }
      currentPdfDoc = pdf;
      currentPdfUrl = url;
    }

    box.innerHTML = '';
    if (pageObserver) pageObserver.disconnect();
    pageCanvases = [];

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = Math.min(box.clientWidth * 0.92, 1100) * readerZoom;
    const first = await pdf.getPage(1);
    if (token !== readerToken) return;
    const base = first.getViewport({ scale: 1 });
    const scale = cssW / base.width;
    const aspect = `${base.width} / ${base.height}`;

    pageObserver = new IntersectionObserver(entries => entries.forEach(async en => {
      if (!en.isIntersecting) return;
      const cv = en.target;
      pageObserver.unobserve(cv);
      const page = await pdf.getPage(Number(cv.dataset.page));
      if (token !== readerToken) return;
      const vp = page.getViewport({ scale: scale * dpr });
      cv.width = vp.width;
      cv.height = vp.height;
      cv.style.width = (vp.width / dpr) + 'px';
      await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      cv.classList.remove('pdf-page-pending');
    }), { root: box, rootMargin: '600px 0px' });

    const frag = document.createDocumentFragment();
    for (let i = 1; i <= pdf.numPages; i++) {
      const cv = document.createElement('canvas');
      cv.className = 'pdf-page-pending';
      cv.dataset.page = i;
      cv.width = 1;
      cv.height = 1;
      cv.style.width = cssW + 'px';
      cv.style.aspectRatio = aspect;
      frag.appendChild(cv);
      pageCanvases.push(cv);
      pageObserver.observe(cv);
    }
    box.appendChild(frag);

    box.scrollTop = ratio * box.scrollHeight;
    if (!keepRatio) buildThumbs(pdf, base, token);
    updateActiveThumb();
    $('zoomLevel').textContent = Math.round(readerZoom * 100) + '%';
  } catch (err) {
    console.error(err);
    if (token === readerToken)
      box.innerHTML = '<p class="pdf-msg">Không mở được tài liệu. Hãy thử nút “Mở tab mới ↗”.</p>';
  }
}

function setZoom(z) {
  readerZoom = Math.max(0.5, Math.min(3, z));
  localStorage.setItem('readerZoom', readerZoom);
  if (readerUrl) renderPDF(readerUrl, true);
}
$('zoomIn').addEventListener('click', () => setZoom(readerZoom + 0.25));
$('zoomOut').addEventListener('click', () => setZoom(readerZoom - 0.25));

let currentBook = null, toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
}

$('readerShare').addEventListener('click', async () => {
  if (!currentBook) return;
  const url = new URL(currentBook.file, location.href).href;
  const data = { title: currentBook.title, text: currentBook.title, url };
  try {
    if (navigator.share) { await navigator.share(data); return; }
    await navigator.clipboard.writeText(url);
    toast('Đã sao chép liên kết');
  } catch (e) {
    if (e.name === 'AbortError') return;
    window.prompt('Sao chép liên kết này:', url);
  }
});

function showReader(b) {
  $('readerTitle').textContent = b.title;
  $('readerMeta').textContent = `${b.author} · ${b.subject} · ${b.year}`;
  $('readerOpen').href = b.file;
  const dl = $('readerDownload');
  dl.href = b.file;
  dl.setAttribute('download', b.file.split('/').pop());
  currentBook = b;
  pdfModal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  fillSummary(b);
  $('thumbs').innerHTML = '';
  renderPDF(b.file, false);
}

function hideReader() {
  readerToken++;
  if (pageObserver) pageObserver.disconnect();
  if (thumbObserver) thumbObserver.disconnect();
  destroyCurrentPdf();
  pageCanvases = [];
  pdfModal.classList.add('hidden');
  document.body.style.overflow = '';
  $('pdfPages').innerHTML = '';
  $('thumbs').innerHTML = '';
}

function openPDF(b) {
  if (!b) return;
  addHistory(b.id);
  showReader(b);
  history.pushState({ reader: b.id }, '');
  if (view === 'recent') {
    renderInto(bookListEl, getRecentBooks(), false);
  } else {
    updateRecentUI();
  }
}

function closePDF() {
  if (pdfModal.classList.contains('hidden')) return;
  if (history.state && history.state.reader) history.back(); else hideReader();
}

window.addEventListener('popstate', hideReader);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closePDF(); });
pdfClose.addEventListener('click', closePDF);

// ---------- Init ----------
(async () => {
  try {
    const [booksData, catData] = await Promise.all([
      fetch('data/books.json').then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      }),
      fetch('data/categories.json')
        .then(r => (r.ok ? r.json() : []))
        .catch(e => { console.warn('Không tải được danh mục', e); return []; })
    ]);

    books = booksData.map(b => {
      const enriched = {
        ...b,
        _yearStr: String(b.year),
        _search: `${b.title || ''} ${b.author || ''} ${(b.tags || []).join(' ')}`.toLowerCase()
      };
      bookMap.set(enriched.id, enriched);
      return enriched;
    });

    catTree = catData;
    indexCats(catTree, null);
    renderTree();

    fillSelect(filterAudience, books.map(b => b.audience).filter(Boolean));
    fillSelect(filterFormat, books.map(b => b.format).filter(Boolean));
    fillSelect(filterSubject, books.map(b => b.subject));
    fillSelect(filterYear, books.map(b => b._yearStr));
    fillSelect(filterType, books.map(b => b.type));
    applyFilters();

    // Tải trước PDF.js khi trình duyệt rảnh (nếu không bật tiết kiệm dữ liệu)
    const conn = navigator.connection;
    if (!conn || (!conn.saveData && conn.effectiveType !== '2g')) {
      const idle = window.requestIdleCallback || (cb => setTimeout(cb, 1500));
      idle(() => ensurePdfJs().catch(() => {}));
    }
  } catch (e) {
    console.error(e);
    bookListEl.innerHTML = '<p class="empty">Lỗi tải dữ liệu. Hãy chạy bằng http server.</p>';
  }
})();
