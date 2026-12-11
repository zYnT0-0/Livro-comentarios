(() => {
    'use strict';

    /* =========================================================
       CONFIGURAÇÃO
       ========================================================= */
    const COMMENTS_URL = 'https://livro-comentarios.netlify.app/';
    const COMMENTS_ORIGIN = new URL(COMMENTS_URL).origin;

    // Aviso de capítulo novo por e-mail. Cole aqui o endereço do seu formulário
    // (ex.: Formspree: 'https://formspree.io/f/xxxxxxxx'). Vazio = o campo de e-mail não aparece.
    const NEWSLETTER_ENDPOINT = '';

    const WORDS_PER_MINUTE = 200;   // velocidade média de leitura
    const SHARE_MAX_CHARS = 420;    // tamanho máximo da frase para compartilhar
    const BOOK_TITLE = 'Quem é você?';

    const root = document.documentElement;
    const $ = (id) => document.getElementById(id);
    const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

    // localStorage pode lançar erro (modo privado, iframe, cookies bloqueados)
    const store = {
        get(key) { try { return localStorage.getItem(key); } catch (e) { return null; } },
        set(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* ignora */ } }
    };
    const readJSON = (key, fallback) => {
        try { const v = JSON.parse(store.get(key)); return v ?? fallback; } catch (e) { return fallback; }
    };

    const el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    };

    // Remove acentos e põe em minúsculas
    const normalize = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

    document.addEventListener('DOMContentLoaded', () => {
        const content = document.querySelector('.chapter-content');
        const bookContainer = document.querySelector('.book-container');
        const header = document.querySelector('header');
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        /* =========================================================
           1. TEMA: claro → sépia → escuro
           ========================================================= */
        const THEMES = ['light', 'sepia', 'dark'];
        const THEME_LABELS = { light: 'claro', sepia: 'sépia', dark: 'escuro' };
        const themeToggle = $('theme-toggle');

        function renderThemeIcons() {
            const current = root.getAttribute('data-theme') || 'light';
            document.querySelectorAll('.theme-icon').forEach((icon) => {
                icon.classList.toggle('active', icon.dataset.theme === current);
            });
            if (themeToggle) {
                const next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
                themeToggle.setAttribute('aria-label', `Tema ${THEME_LABELS[current]}. Mudar para ${THEME_LABELS[next]}`);
                themeToggle.title = `Tema: ${THEME_LABELS[current]}`;
            }
            const meta = document.querySelector('meta[name="theme-color"]');
            if (meta) meta.content = getComputedStyle(document.body).getPropertyValue('--book-bg-color').trim() || '#ffffff';
        }

        themeToggle?.addEventListener('click', () => {
            const current = root.getAttribute('data-theme') || 'light';
            const next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
            root.setAttribute('data-theme', next);
            store.set('theme', next);
            renderThemeIcons();
        });
        renderThemeIcons();

        /* =========================================================
           2. TAMANHO E TIPO DE FONTE
           ========================================================= */
        let fontSize = parseFloat(store.get('fontSize')) || 1.1;
        const applyFontSize = () => {
            fontSize = Math.round(clamp(fontSize, 0.9, 1.5) * 10) / 10; // evita 1.2000000000000002
            root.style.setProperty('--base-font-size', `${fontSize}rem`);
            store.set('fontSize', String(fontSize));
        };
        applyFontSize();
        $('font-size-increase')?.addEventListener('click', () => { fontSize += 0.1; applyFontSize(); });
        $('font-size-decrease')?.addEventListener('click', () => { fontSize -= 0.1; applyFontSize(); });

        const fontSelect = $('font-select');
        if (fontSelect) {
            fontSelect.value = root.getAttribute('data-font') || 'serif';
            fontSelect.addEventListener('change', () => {
                const value = fontSelect.value;
                if (value === 'serif') root.removeAttribute('data-font');
                else root.setAttribute('data-font', value);
                store.set('fontFamily', value);
            });
        }

        /* =========================================================
           3. CAPÍTULOS: dados, tempo de leitura e fim de capítulo
           Capítulos com a classe "em-reformulacao" (ex.: Capítulo 8) NÃO entram em:
           tempo de leitura, progresso, comentários próprios, busca, EPUB e "capítulo novo".
           (Feito ANTES de inserir qualquer elemento novo, para contar só o texto do livro.)
           ========================================================= */
        const titles = Array.from(document.querySelectorAll('.chapter-title'));
        const chapters = titles.map((titleEl, i) => {
            const next = titles[i + 1] || null;
            const reform = titleEl.classList.contains('em-reformulacao');
            let words = 0;
            if (!reform) {
                let node = titleEl.nextElementSibling;
                while (node && node !== next) {
                    words += (node.textContent.match(/\S+/g) || []).length;
                    node = node.nextElementSibling;
                }
            }
            return {
                el: titleEl,
                id: titleEl.id,
                title: titleEl.textContent.trim(),
                next,
                reform,
                minutes: Math.max(1, Math.round(words / WORDS_PER_MINUTE))
            };
        });
        const chapterById = (id) => chapters.find((c) => c.id === id) || null;
        const readable = chapters.filter((c) => !c.reform);

        chapters.forEach((c) => {
            if (c.reform) return;

            // "⏱ 6 min de leitura" logo abaixo do título
            c.el.insertAdjacentElement('afterend', el('p', 'reading-time', `⏱ ${c.minutes} min de leitura`));

            // "Comentar este capítulo" no fim de cada capítulo
            const end = el('div', 'chapter-end');
            const btn = el('button', 'comment-chapter', 'Comentar este capítulo');
            btn.type = 'button';
            btn.addEventListener('click', () => openComments(c.id));
            end.appendChild(btn);

            let anchor = c.next;
            if (anchor && anchor.previousElementSibling?.tagName === 'HR') anchor = anchor.previousElementSibling;
            if (anchor) anchor.parentNode.insertBefore(end, anchor);
            else content.appendChild(end);
        });

        /* =========================================================
           4. SUMÁRIO (tempo de leitura, progresso e "novo")
           ========================================================= */
        const tocToggle = $('toc-toggle');
        const tocList = $('toc-list');
        const BUCKETS = 20;        // cada capítulo é dividido em 20 partes
        const READ_SECONDS = 3;    // tempo mínimo na faixa de leitura para a parte contar como lida
        const readData = readJSON('chapterRead', {}); // { chapterId: [segundos de cada parte] }
        const chapterFraction = (id) => {
            const a = readData[id];
            return a ? a.filter((sec) => sec >= READ_SECONDS).length / BUCKETS : 0;
        };
        let progressDirty = false;

        // Capítulos novos desde a última visita (detecção local, sem servidor).
        // Um capítulo em reformulação só conta como "novo" quando for liberado.
        const trackedIds = readable.map((c) => c.id);
        let seen = readJSON('seenChapters', null);
        let newIds = [];
        if (Array.isArray(seen)) newIds = trackedIds.filter((id) => !seen.includes(id));
        else { seen = trackedIds.slice(); store.set('seenChapters', JSON.stringify(seen)); }

        function markSeen(id) {
            const i = newIds.indexOf(id);
            if (i === -1) return;
            newIds.splice(i, 1);
            seen.push(id);
            store.set('seenChapters', JSON.stringify(seen));
            tocList?.querySelectorAll('.toc-new').forEach((tag) => {
                if (tag.closest('a')?.getAttribute('href') === `#${id}`) tag.remove();
            });
        }

        function goTo(id, updateHash = true) {
            const target = document.getElementById(id);
            if (!target) return;
            target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
            if (updateHash) history.replaceState(null, '', `#${id}`);
        }

        function setToc(open) {
            if (!tocList || !tocToggle) return;
            if (open) { refreshToc(); header?.classList.remove('header-hidden'); }
            tocList.classList.toggle('hidden', !open);
            tocToggle.setAttribute('aria-expanded', String(open));
        }

        function refreshToc() {
            if (!tocList) return;
            tocList.querySelectorAll('li[data-chapter]').forEach((li) => {
                const c = chapterById(li.dataset.chapter);
                const metaEl = li.querySelector('.toc-meta');
                const bar = li.querySelector('.toc-bar');
                if (c.reform) {
                    metaEl.textContent = 'Em reformulação';
                    bar.hidden = true;
                    return;
                }
                const p = chapterFraction(c.id);
                let meta = `${c.minutes} min de leitura`;
                if (p >= 0.95) meta += ' · concluído';
                else if (p >= 0.02) meta += ` · ${Math.round(p * 100)}% lido`;
                metaEl.textContent = meta;
                bar.querySelector('i').style.width = `${Math.round(Math.min(1, p) * 100)}%`;
            });
        }

        if (tocList) {
            tocList.innerHTML = '';
            chapters.forEach((c) => {
                const li = el('li');
                li.dataset.chapter = c.id;
                const a = el('a');
                a.href = `#${c.id}`;
                const title = el('span', 'toc-title', (c.reform ? '⚠️ ' : '') + c.title);
                if (newIds.includes(c.id)) title.appendChild(el('em', 'toc-new', 'novo'));
                const bar = el('span', 'toc-bar');
                bar.appendChild(document.createElement('i'));
                a.append(title, el('span', 'toc-meta'), bar);
                a.addEventListener('click', (event) => {
                    event.preventDefault();
                    goTo(c.id);
                    setToc(false);
                });
                li.appendChild(a);
                tocList.appendChild(li);
            });

            // Atalhos de download no fim do sumário
            const actions = el('li', 'toc-actions');
            [['pdf', 'Baixar PDF'], ['epub', 'Baixar EPUB']].forEach(([kind, label]) => {
                const b = el('button', 'toc-action', label);
                b.type = 'button';
                b.addEventListener('click', () => { setToc(false); download(kind); });
                actions.appendChild(b);
            });
            tocList.appendChild(actions);
            refreshToc();
        }

        tocToggle?.addEventListener('click', (event) => {
            event.stopPropagation();
            setToc(tocList.classList.contains('hidden'));
        });

        document.addEventListener('click', (event) => {
            if (tocList && !tocList.classList.contains('hidden') &&
                !tocList.contains(event.target) && !tocToggle.contains(event.target)) setToc(false);
        });

        /* =========================================================
           5. MEDIDAS, PROGRESSO POR CAPÍTULO, CABEÇALHO E BARRA
           ========================================================= */
        const progressBar = $('progress-bar');
        let metrics = [];

        function measure() {
            if (header) root.style.setProperty('--header-h', `${header.offsetHeight}px`);
            const sy = window.scrollY;
            const contentBottom = content.getBoundingClientRect().bottom + sy;
            metrics = chapters.map((c, i) => ({
                top: c.el.getBoundingClientRect().top + sy,
                end: chapters[i + 1] ? chapters[i + 1].el.getBoundingClientRect().top + sy : contentBottom
            }));
        }
        measure();
        window.addEventListener('resize', measure);
        window.addEventListener('load', measure);
        if (document.fonts?.ready) document.fonts.ready.then(measure);
        if ('ResizeObserver' in window) {
            if (header) new ResizeObserver(measure).observe(header);
            new ResizeObserver(measure).observe(content);
        }

        let currentChapterId = chapters[0]?.id || null;
        let lastY = window.scrollY;
        let ticking = false;

        // Uma parte do capítulo só conta como lida depois de ficar alguns segundos na faixa de leitura
        // (meio da tela). Rolar rápido, pular pelo sumário ou voltar para cima NÃO marca nada.
        function trackReading() {
            if (document.hidden || !metrics.length || panel?.classList.contains('active')) return;
            const sy = window.scrollY;
            const a = sy + window.innerHeight * 0.25;
            const b = sy + window.innerHeight * 0.65;
            chapters.forEach((c, i) => {
                if (c.reform) return;
                const m = metrics[i];
                if (b < m.top || a > m.end) return;
                const span = Math.max(1, m.end - m.top);
                const from = clamp(Math.floor(((a - m.top) / span) * BUCKETS), 0, BUCKETS - 1);
                const to = clamp(Math.floor(((b - m.top) / span) * BUCKETS), 0, BUCKETS - 1);
                const arr = readData[c.id] || (readData[c.id] = new Array(BUCKETS).fill(0));
                for (let k = from; k <= to; k++) {
                    if (arr[k] < READ_SECONDS) { arr[k] += 0.5; progressDirty = true; }
                }
            });
            if (progressDirty && tocList && !tocList.classList.contains('hidden')) refreshToc();
        }
        setInterval(trackReading, 500);

        function updateCurrentChapter() {
            const line = (header?.offsetHeight || 0) + window.innerHeight * 0.25;
            let found = null;
            for (const c of chapters) {
                if (c.el.getBoundingClientRect().top <= line) found = c; else break;
            }
            currentChapterId = found ? found.id : null;
            tocList?.querySelectorAll('a').forEach((a) => {
                if (found && a.getAttribute('href') === `#${found.id}`) a.setAttribute('aria-current', 'true');
                else a.removeAttribute('aria-current');
            });
            if (found && !found.reform) markSeen(found.id);
        }

        function onScroll() {
            const y = window.scrollY;
            const max = document.documentElement.scrollHeight - document.documentElement.clientHeight;
            if (progressBar) progressBar.style.width = max > 0 ? `${Math.min(100, (y / max) * 100)}%` : '100%';

            if (header) {
                const menuOpen = !tocList?.classList.contains('hidden');
                if (menuOpen || y < 80) header.classList.remove('header-hidden');
                else if (y > lastY + 6) header.classList.add('header-hidden');
                else if (y < lastY - 6) header.classList.remove('header-hidden');
            }
            lastY = y;

            updateCurrentChapter();
            if (!shareBtn.hidden) updateShareButton();
            ticking = false;
        }

        window.addEventListener('scroll', () => {
            if (!ticking) { ticking = true; requestAnimationFrame(onScroll); }
            scheduleSave();
        }, { passive: true });

        /* =========================================================
           6. SALVAR POSIÇÃO E "CONTINUAR DE ONDE PAROU"
           ========================================================= */
        let saveTimer = null;

        function savePosition() {
            if (progressDirty) { store.set('chapterRead', JSON.stringify(readData)); progressDirty = false; }
            if (window.scrollY < 200 || !currentChapterId) return;
            const chapter = document.getElementById(currentChapterId);
            if (!chapter) return;
            const offset = Math.max(0, window.scrollY - (chapter.getBoundingClientRect().top + window.scrollY));
            store.set('readingPosition', JSON.stringify({ id: currentChapterId, offset: Math.round(offset) }));
        }
        function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(savePosition, 400); }

        // 'beforeunload' não é confiável no celular; estes eventos são
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') savePosition(); });
        window.addEventListener('pagehide', savePosition);

        const toast = $('resume-toast');
        if (toast && !location.hash) {
            const saved = readJSON('readingPosition', null);
            const target = saved && document.getElementById(saved.id);
            if (target) {
                $('resume-label').textContent = `Continuar: ${target.textContent}`;
                toast.hidden = false;
                $('resume-go').addEventListener('click', () => {
                    const top = target.getBoundingClientRect().top + window.scrollY + (saved.offset || 0);
                    window.scrollTo({ top: top - (header?.offsetHeight || 0), behavior: reduceMotion ? 'auto' : 'smooth' });
                    toast.hidden = true;
                });
                $('resume-dismiss').addEventListener('click', () => { toast.hidden = true; });
                // some sozinho assim que a pessoa começar a ler por conta própria
                window.addEventListener('scroll', () => { if (window.scrollY > 600) toast.hidden = true; }, { passive: true });
            }
        }

        /* =========================================================
           7. AVISO DE CAPÍTULO NOVO (desde a última visita)
           ========================================================= */
        if (newIds.length) {
            const first = chapterById(newIds[0]);
            const news = el('div');
            news.id = 'news-toast';
            news.setAttribute('role', 'status');
            const label = el('span', null, newIds.length > 1
                ? `${newIds.length} capítulos novos desde sua última visita`
                : `Capítulo novo: ${first.title}`);
            const go = el('button', 'toast-go', 'Ler');
            go.type = 'button';
            go.addEventListener('click', () => { goTo(first.id); news.remove(); });
            const close = el('button', 'toast-close', '✕');
            close.type = 'button';
            close.setAttribute('aria-label', 'Dispensar');
            close.addEventListener('click', () => news.remove());
            news.append(label, go, close);
            document.body.appendChild(news);
        }

        /* =========================================================
           8. BUSCA NO TEXTO (a sua, mantida; botão 🔍 ao lado dos controles)
           ========================================================= */
        const searchBtn = document.createElement('button');
        searchBtn.id = 'search-toggle';
        searchBtn.type = 'button';
        searchBtn.textContent = '🔍';
        searchBtn.title = 'Buscar (atalho: /)';
        searchBtn.setAttribute('aria-label', 'Buscar no livro');
        document.querySelector('.controls')?.appendChild(searchBtn);

        const searchPanel = document.createElement('div');
        searchPanel.id = 'search-panel';
        searchPanel.hidden = true;
        searchPanel.innerHTML =
            '<div class="search-bar"><input id="search-input" type="search" placeholder="Buscar no livro…" autocomplete="off" aria-label="Buscar no livro">' +
            '<button id="search-close" type="button" aria-label="Fechar busca">✕</button></div>' +
            '<div id="search-status"></div><ul id="search-results"></ul>';
        document.body.appendChild(searchPanel);

        const searchInput = $('search-input');
        const searchResults = $('search-results');
        const searchStatus = $('search-status');
        const blocks = Array.from(document.querySelectorAll('.chapter-content p, .chapter-content h2, .chapter-content h3'))
            .filter((node) => !node.closest('.chapter-notice') && !node.classList.contains('reading-time') && !node.closest('.chapter-end'))
            .map((node) => ({ el: node, text: node.textContent.replace(/\s+/g, ' ').trim() }))
            .map((b) => ({ ...b, norm: normalize(b.text) }));

        const chapterOf = (node) => {
            let found = null;
            for (const c of chapters) {
                if (c.el.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) found = c; else break;
            }
            return found;
        };

        function openSearch(open) {
            searchPanel.hidden = !open;
            if (open) { setToc(false); searchInput.focus(); searchInput.select(); }
            else searchBtn.focus();
        }

        function runSearch() {
            const q = normalize(searchInput.value.trim());
            searchResults.innerHTML = '';
            if (q.length < 2) { searchStatus.textContent = q ? 'Digite pelo menos 2 letras.' : ''; return; }
            const hits = blocks.filter((b) => b.norm.includes(q));
            searchStatus.textContent = hits.length ? `${hits.length} resultado${hits.length > 1 ? 's' : ''}` : 'Nenhum resultado.';
            hits.slice(0, 40).forEach((b) => {
                const pos = b.norm.indexOf(q);
                const start = Math.max(0, pos - 40);
                const end = Math.min(b.text.length, pos + q.length + 80);
                const li = document.createElement('li');
                const btn = document.createElement('button');
                btn.type = 'button';
                const where = document.createElement('small');
                where.textContent = chapterOf(b.el)?.title || '';
                const snippet = document.createElement('span');
                const mark = document.createElement('mark');
                mark.textContent = b.text.slice(pos, pos + q.length);
                snippet.append((start > 0 ? '…' : '') + b.text.slice(start, pos), mark, b.text.slice(pos + q.length, end) + (end < b.text.length ? '…' : ''));
                btn.append(where, snippet);
                btn.addEventListener('click', () => {
                    openSearch(false);
                    b.el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
                    b.el.classList.add('search-hit');
                    setTimeout(() => b.el.classList.remove('search-hit'), 2500);
                });
                li.appendChild(btn);
                searchResults.appendChild(li);
            });
        }

        searchBtn.addEventListener('click', () => openSearch(searchPanel.hidden));
        $('search-close').addEventListener('click', () => openSearch(false));
        searchInput.addEventListener('input', runSearch);
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !searchPanel.hidden) openSearch(false); });

        // Atalhos: "/" ou Ctrl+K abrem a busca
        document.addEventListener('keydown', (event) => {
            const t = event.target;
            const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
            if ((event.key === '/' && !typing && !event.ctrlKey && !event.metaKey) ||
                ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k')) {
                event.preventDefault();
                openSearch(true);
            }
        });

        /* =========================================================
           9. COMENTÁRIOS (por capítulo)
           ========================================================= */
        const toggleComments = $('comments-toggle');
        const panel = $('comments-panel');
        const closeBtn = $('close-comments');
        const backdrop = $('comments-backdrop');
        const iframe = $('comments-iframe');
        const fallback = $('comments-fallback');
        const loading = $('comments-loading');
        let loadedKey = null;
        let loadTimer = null;

        // Nome do capítulo no topo do painel (entre "Abrir em nova aba" e o ✖)
        const commentsLabel = el('span', 'comments-chapter');
        const commentsTop = panel?.querySelector('.comments-top');
        if (commentsTop && closeBtn) commentsTop.insertBefore(commentsLabel, closeBtn);

        function showFallback() {
            fallback?.classList.add('show');
            if (loading) loading.hidden = true;
        }

        iframe?.addEventListener('load', () => {
            if (!iframe.getAttribute('src')) return;
            clearTimeout(loadTimer);
            if (loading) loading.hidden = true;
            const c = chapterById(loadedKey);
            if (c) {
                // Se o app de comentários escutar esta mensagem, ele já sabe de qual capítulo se trata
                try { iframe.contentWindow.postMessage({ type: 'chapter', id: c.id, title: c.title }, COMMENTS_ORIGIN); } catch (e) { /* ignora */ }
            }
        });

        function loadComments(c) {
            const key = c ? c.id : 'geral';
            if (!iframe || loadedKey === key) return;
            loadedKey = key;
            if (loading) loading.hidden = false;
            fallback?.classList.remove('show');
            clearTimeout(loadTimer);
            iframe.src = c
                ? `${COMMENTS_URL}?capitulo=${encodeURIComponent(c.id)}&titulo=${encodeURIComponent(c.title)}`
                : COMMENTS_URL;
            loadTimer = setTimeout(showFallback, 10000); // se nada carregar em 10s, oferece abrir em nova aba
        }

        function openComments(chapterId) {
            if (!panel) return;
            // Capítulo em reformulação (ou capa) → comentários gerais do livro
            let c = chapterById(chapterId || currentChapterId);
            if (c && c.reform) c = null;
            commentsLabel.textContent = c ? c.title : 'Comentários gerais';
            loadComments(c);
            panel.classList.add('active');
            panel.removeAttribute('inert');
            panel.setAttribute('aria-hidden', 'false');
            backdrop?.classList.add('active');
            document.body.style.overflow = 'hidden';
            toggleComments?.setAttribute('aria-expanded', 'true');
            closeBtn?.focus();
        }

        function closeComments() {
            if (!panel) return;
            panel.classList.remove('active');
            panel.setAttribute('inert', '');
            panel.setAttribute('aria-hidden', 'true');
            backdrop?.classList.remove('active');
            document.body.style.overflow = '';
            toggleComments?.setAttribute('aria-expanded', 'false');
            toggleComments?.focus();
        }

        toggleComments?.addEventListener('click', () => openComments());
        closeBtn?.addEventListener('click', closeComments);
        backdrop?.addEventListener('click', closeComments);

        // Só aceita mensagens vindas do app de comentários
        window.addEventListener('message', (event) => {
            if (event.origin !== COMMENTS_ORIGIN) return;
            const data = typeof event.data === 'string' ? event.data : JSON.stringify(event.data || '');
            if (data.includes('auth/')) showFallback();
        });

        // Ajuste de posição do botão no navegador da Xiaomi
        if (navigator.userAgent.toLowerCase().includes('miuibrowser') && toggleComments) {
            toggleComments.style.right = '10px';
            toggleComments.style.bottom = '110px';
        }

        /* =========================================================
           10. COMPARTILHAR FRASE (gera imagem 1080×1920 para Stories)
           ========================================================= */
        const PALETTES = {
            dark:  { bg: '#161616', fg: '#f2f2f2', sub: '#a8a8a8', accent: '#4CAF50' },
            light: { bg: '#f9f9f9', fg: '#222222', sub: '#666666', accent: '#007bff' },
            sepia: { bg: '#f1e5cc', fg: '#3b2f22', sub: '#7a6650', accent: '#a9622a' }
        };
        const STYLE_LABELS = { dark: 'Escuro', light: 'Claro', sepia: 'Sépia' };

        const shareBtn = el('button', null, 'Compartilhar frase');
        shareBtn.id = 'share-quote';
        shareBtn.type = 'button';
        shareBtn.hidden = true;
        document.body.appendChild(shareBtn);

        function getSelectionInfo() {
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
            const range = sel.getRangeAt(0);
            const anc = range.commonAncestorContainer;
            const host = anc.nodeType === 1 ? anc : anc.parentElement;
            if (!host || !content.contains(host) || host.closest('.chapter-notice')) return null;
            const text = sel.toString().replace(/\s+/g, ' ').trim();
            if (text.length < 8 || text.length > SHARE_MAX_CHARS) return null;
            return { text, rect: range.getBoundingClientRect(), chapter: chapterOf(host) };
        }

        let pendingQuote = null;

        function updateShareButton() {
            const info = getSelectionInfo();
            if (!info || panel?.classList.contains('active')) { shareBtn.hidden = true; return; }
            pendingQuote = info;
            shareBtn.hidden = false;
            const coarse = window.matchMedia('(pointer: coarse)').matches;
            const w = shareBtn.offsetWidth || 160;
            let top = info.rect.bottom + (coarse ? 38 : 10);
            if (top > window.innerHeight - 56) top = Math.max(8, info.rect.top - (coarse ? 92 : 50));
            const left = clamp(info.rect.left + info.rect.width / 2 - w / 2, 8, window.innerWidth - w - 8);
            shareBtn.style.top = `${top}px`;
            shareBtn.style.left = `${left}px`;
        }

        let selTimer = null;
        document.addEventListener('selectionchange', () => { clearTimeout(selTimer); selTimer = setTimeout(updateShareButton, 180); });

        // Guarda a frase ao tocar, antes de a seleção sumir
        shareBtn.addEventListener('pointerdown', (event) => { event.preventDefault(); pendingQuote = getSelectionInfo() || pendingQuote; });
        shareBtn.addEventListener('click', () => {
            if (!pendingQuote) return;
            openShareModal(pendingQuote.text, pendingQuote.chapter?.title || '');
            shareBtn.hidden = true;
        });

        function wrapLines(ctx, text, maxWidth) {
            const lines = [];
            let line = '';
            text.split(' ').forEach((word) => {
                const test = line ? `${line} ${word}` : word;
                if (ctx.measureText(test).width <= maxWidth || !line) line = test;
                else { lines.push(line); line = word; }
            });
            if (line) lines.push(line);
            return lines;
        }

        async function drawQuote(text, styleKey, chapterTitle) {
            try {
                await Promise.all([
                    document.fonts.load('italic 400 48px Merriweather'),
                    document.fonts.load('400 30px "Open Sans"')
                ]);
            } catch (e) { /* usa fonte reserva */ }

            const W = 1080, H = 1920, M = 120;
            const pal = PALETTES[styleKey] || PALETTES.dark;
            const canvas = document.createElement('canvas');
            canvas.width = W;
            canvas.height = H;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = pal.bg;
            ctx.fillRect(0, 0, W, H);

            const clean = text.replace(/^["“”]+|["“”]+$/g, '').trim();
            const quote = `“${clean}”`;
            const maxW = W - M * 2;
            const maxH = 1000;
            let size = 68;
            let lines = [];
            for (; size >= 32; size -= 2) {
                ctx.font = `italic 400 ${size}px Merriweather, Georgia, serif`;
                lines = wrapLines(ctx, quote, maxW);
                if (lines.length * size * 1.5 <= maxH) break;
            }

            const lh = size * 1.5;
            const blockH = lines.length * lh;
            const startY = (H - blockH) / 2 - 30;

            ctx.fillStyle = pal.accent;
            ctx.fillRect((W - 120) / 2, startY - 80, 120, 6);

            ctx.fillStyle = pal.fg;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.font = `italic 400 ${size}px Merriweather, Georgia, serif`;
            lines.forEach((l, i) => ctx.fillText(l, W / 2, startY + i * lh));

            ctx.fillStyle = pal.fg;
            ctx.font = 'italic 400 58px Merriweather, Georgia, serif';
            ctx.fillText(BOOK_TITLE, W / 2, H - 330);

            if (chapterTitle) {
                ctx.fillStyle = pal.sub;
                ctx.font = '400 30px "Open Sans", system-ui, sans-serif';
                let t = chapterTitle;
                while (ctx.measureText(t).width > maxW && t.length > 4) t = t.slice(0, -2);
                if (t !== chapterTitle) t = `${t.trim()}…`;
                ctx.fillText(t, W / 2, H - 240);
            }

            const host = location.protocol.startsWith('http') && !/^(localhost|127\.|192\.168\.)/.test(location.hostname) ? location.host : '';
            if (host) {
                ctx.fillStyle = pal.sub;
                ctx.font = '400 28px "Open Sans", system-ui, sans-serif';
                ctx.fillText(host, W / 2, H - 175);
            }
            return canvas;
        }

        let shareModal = null;
        const shareState = { text: '', chapterTitle: '', style: 'dark', blob: null, url: null };

        async function renderShare() {
            const preview = shareModal.querySelector('img');
            const canvas = await drawQuote(shareState.text, shareState.style, shareState.chapterTitle);
            const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
            if (shareState.url) URL.revokeObjectURL(shareState.url);
            shareState.blob = blob;
            shareState.url = URL.createObjectURL(blob);
            preview.src = shareState.url;
            shareModal.querySelectorAll('.chip').forEach((chip) => {
                chip.setAttribute('aria-pressed', String(chip.dataset.style === shareState.style));
            });
        }

        function closeShareModal() {
            if (!shareModal) return;
            shareModal.hidden = true;
            document.body.style.overflow = '';
        }

        function buildShareModal() {
            shareModal = el('div', 'share-modal');
            shareModal.hidden = true;
            const dialog = el('div', 'share-dialog');
            dialog.setAttribute('role', 'dialog');
            dialog.setAttribute('aria-label', 'Compartilhar frase');
            dialog.setAttribute('aria-modal', 'true');

            const img = el('img');
            img.alt = 'Prévia da imagem da frase';

            const chips = el('div', 'share-chips');
            Object.keys(PALETTES).forEach((key) => {
                const chip = el('button', 'chip', STYLE_LABELS[key]);
                chip.type = 'button';
                chip.dataset.style = key;
                chip.addEventListener('click', () => { shareState.style = key; renderShare(); });
                chips.appendChild(chip);
            });

            const actions = el('div', 'share-actions');
            const shareNow = el('button', 'primary', 'Compartilhar');
            shareNow.type = 'button';
            shareNow.id = 'share-now';
            const copy = el('button', null, 'Copiar imagem');
            copy.type = 'button';
            copy.id = 'share-copy';
            const save = el('button', null, 'Baixar imagem');
            save.type = 'button';
            save.id = 'share-save';
            const close = el('button', null, 'Fechar');
            close.type = 'button';
            actions.append(shareNow, copy, save, close);

            const saveFile = () => {
                const a = document.createElement('a');
                a.href = shareState.url;
                a.download = 'quem-e-voce-frase.png';
                document.body.appendChild(a);
                a.click();
                a.remove();
            };

            shareNow.addEventListener('click', async () => {
                if (!shareState.blob) return;
                const file = new File([shareState.blob], 'quem-e-voce-frase.png', { type: 'image/png' });
                if (navigator.canShare && navigator.canShare({ files: [file] })) {
                    try { await navigator.share({ files: [file], title: BOOK_TITLE }); } catch (e) { /* cancelado */ }
                } else saveFile();
            });
            copy.addEventListener('click', async () => {
                if (!shareState.blob) return;
                try {
                    await navigator.clipboard.write([new ClipboardItem({ 'image/png': shareState.blob })]);
                    copy.textContent = 'Copiado! Agora é só colar (Ctrl+V)';
                } catch (e) {
                    copy.textContent = 'Não foi possível copiar';
                }
                setTimeout(() => { copy.textContent = 'Copiar imagem'; }, 3000);
            });
            save.addEventListener('click', saveFile);
            close.addEventListener('click', closeShareModal);
            shareModal.addEventListener('click', (e) => { if (e.target === shareModal) closeShareModal(); });

            dialog.append(img, chips, actions);
            shareModal.appendChild(dialog);
            document.body.appendChild(shareModal);
        }

        async function openShareModal(text, chapterTitle) {
            if (!shareModal) buildShareModal();
            const theme = root.getAttribute('data-theme');
            shareState.text = text;
            shareState.chapterTitle = chapterTitle;
            shareState.style = PALETTES[theme] ? theme : 'dark';
            // "Compartilhar" só aparece se o aparelho abre o menu de compartilhamento com arquivos
            const canShareFiles = !!(navigator.canShare && navigator.canShare({ files: [new File([''], 'a.png', { type: 'image/png' })] }));
            shareModal.querySelector('#share-now').hidden = !canShareFiles;
            shareModal.querySelector('#share-copy').hidden = !(navigator.clipboard && window.ClipboardItem);
            shareModal.querySelector('#share-copy').textContent = 'Copiar imagem';
            shareModal.hidden = false;
            document.body.style.overflow = 'hidden';
            window.getSelection()?.removeAllRanges();
            await renderShare();
            shareModal.querySelector('.share-actions button:not([hidden])')?.focus();
        }

        /* =========================================================
           11. DOWNLOAD: PDF (impressão) e EPUB (gerado no navegador)
           O EPUB leva só os capítulos liberados (sem os "em reformulação").
           ========================================================= */
        const xmlEsc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const encoder = new TextEncoder();

        const CRC_TABLE = (() => {
            const t = new Uint32Array(256);
            for (let n = 0; n < 256; n++) {
                let c = n;
                for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
                t[n] = c >>> 0;
            }
            return t;
        })();

        function crc32(bytes) {
            let c = 0xFFFFFFFF;
            for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
            return (c ^ 0xFFFFFFFF) >>> 0;
        }

        // ZIP sem compressão (suficiente para EPUB; "mimetype" precisa ser o primeiro arquivo)
        function zipStore(files) {
            const now = new Date();
            const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
            const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
            const parts = [];
            const central = [];
            let offset = 0;

            files.forEach((f) => {
                const name = encoder.encode(f.name);
                const data = f.data;
                const crc = crc32(data);

                const lh = new DataView(new ArrayBuffer(30));
                lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
                lh.setUint16(8, 0, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
                lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
                lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
                parts.push(new Uint8Array(lh.buffer), name, data);

                const ch = new DataView(new ArrayBuffer(46));
                ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
                ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, dosTime, true);
                ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true);
                ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
                ch.setUint32(42, offset, true);
                central.push(new Uint8Array(ch.buffer), name);

                offset += 30 + name.length + data.length;
            });

            const cdSize = central.reduce((s, c) => s + c.length, 0);
            const end = new DataView(new ArrayBuffer(22));
            end.setUint32(0, 0x06054b50, true);
            end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
            end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);

            return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/epub+zip' });
        }

        function chapterXhtml(c) {
            const ser = new XMLSerializer();
            let body = `<h1>${xmlEsc(c.title)}</h1>\n`;
            let node = c.el.nextElementSibling;
            while (node && node !== c.next) {
                if (!node.matches('.reading-time, .chapter-end, .chapter-notice, hr')) {
                    const clone = node.cloneNode(true);
                    clone.classList.remove('search-hit');
                    body += ser.serializeToString(clone).replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '') + '\n';
                }
                node = node.nextElementSibling;
            }
            return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="pt-BR" lang="pt-BR">\n<head><meta charset="utf-8"/><title>${xmlEsc(c.title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>\n<body>\n${body}</body>\n</html>`;
        }

        async function buildEpub() {
            const pad = (n) => String(n + 1).padStart(2, '0');
            const uuid = (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
            const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');

            let cover = null;
            try {
                const res = await fetch('capa.jpg');
                if (res.ok) cover = new Uint8Array(await res.arrayBuffer());
            } catch (e) { /* sem capa (ex.: abrindo pelo arquivo, sem servidor) */ }

            const css = 'body{font-family:serif;line-height:1.6;margin:5%}h1{text-align:center;margin:1.5em 0 1em;font-size:1.6em}h2{font-size:1.25em;margin-top:1.8em}p{margin:0 0 1em;text-align:justify}blockquote{margin:1.2em 0;padding-left:1em;border-left:3px solid #999;font-style:italic}';

            const manifest = readable.map((c, i) => `<item id="c${pad(i)}" href="ch${pad(i)}.xhtml" media-type="application/xhtml+xml"/>`).join('\n    ');
            const spine = readable.map((c, i) => `<itemref idref="c${pad(i)}"/>`).join('\n    ');
            const navItems = readable.map((c, i) => `<li><a href="ch${pad(i)}.xhtml">${xmlEsc(c.title)}</a></li>`).join('\n      ');

            const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="pt-BR">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:${uuid}</dc:identifier>
    <dc:title>${xmlEsc(BOOK_TITLE)}</dc:title>
    <dc:language>pt-BR</dc:language>
    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="style.css" media-type="text/css"/>
    ${cover ? '<item id="cover" href="capa.jpg" media-type="image/jpeg" properties="cover-image"/>' : ''}
    ${manifest}
  </manifest>
  <spine>
    ${spine}
  </spine>
</package>`;

            const nav = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="pt-BR" lang="pt-BR">
<head><meta charset="utf-8"/><title>Sumário</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Sumário</h1>
    <ol>
      ${navItems}
    </ol>
  </nav>
</body>
</html>`;

            const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

            const files = [
                { name: 'mimetype', data: encoder.encode('application/epub+zip') },
                { name: 'META-INF/container.xml', data: encoder.encode(container) },
                { name: 'OEBPS/content.opf', data: encoder.encode(opf) },
                { name: 'OEBPS/nav.xhtml', data: encoder.encode(nav) },
                { name: 'OEBPS/style.css', data: encoder.encode(css) }
            ];
            if (cover) files.push({ name: 'OEBPS/capa.jpg', data: cover });
            readable.forEach((c, i) => files.push({ name: `OEBPS/ch${pad(i)}.xhtml`, data: encoder.encode(chapterXhtml(c)) }));
            return zipStore(files);
        }

        let downloading = false;
        async function download(kind) {
            if (kind === 'pdf') {
                // Abre a janela de impressão; escolha "Salvar como PDF" no destino
                window.print();
                return;
            }
            if (downloading) return;
            downloading = true;
            try {
                const blob = await buildEpub();
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'Quem-e-voce.epub';
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 10000);
            } finally {
                downloading = false;
            }
        }

        /* =========================================================
           12. FIM DO LIVRO: downloads + aviso de capítulo novo por e-mail
           ========================================================= */
        const bookEnd = el('section', 'book-end');
        bookEnd.appendChild(el('h2', null, 'Leve o livro com você'));
        const endActions = el('div', 'book-end-actions');
        [['pdf', 'Baixar PDF'], ['epub', 'Baixar EPUB']].forEach(([kind, label]) => {
            const b = el('button', null, label);
            b.type = 'button';
            b.addEventListener('click', () => download(kind));
            endActions.appendChild(b);
        });
        bookEnd.appendChild(endActions);

        if (NEWSLETTER_ENDPOINT) {
            const form = el('form', 'notify-form');
            const label = el('label', null, 'Quer ser avisado quando sair um capítulo novo?');
            label.htmlFor = 'notify-email';
            const row = el('div', 'notify-row');
            const email = el('input');
            email.id = 'notify-email';
            email.type = 'email';
            email.name = 'email';
            email.required = true;
            email.placeholder = 'seu@email.com';
            email.autocomplete = 'email';
            const send = el('button', null, 'Avisar-me');
            send.type = 'submit';
            row.append(email, send);
            const msg = el('p', 'notify-msg');
            msg.setAttribute('role', 'status');
            form.append(label, row, msg);

            form.addEventListener('submit', async (event) => {
                event.preventDefault();
                send.disabled = true;
                msg.textContent = 'Enviando…';
                try {
                    const res = await fetch(NEWSLETTER_ENDPOINT, {
                        method: 'POST',
                        headers: { Accept: 'application/json' },
                        body: new FormData(form)
                    });
                    if (!res.ok) throw new Error('falhou');
                    msg.textContent = 'Pronto! Você será avisado quando houver capítulo novo.';
                    form.reset();
                } catch (e) {
                    msg.textContent = 'Não foi possível enviar agora. Tente novamente mais tarde.';
                } finally {
                    send.disabled = false;
                }
            });
            bookEnd.appendChild(form);
        }
        bookContainer?.appendChild(bookEnd);

        /* =========================================================
           13. TECLADO E INICIALIZAÇÃO
           ========================================================= */
        document.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            if (shareModal && !shareModal.hidden) closeShareModal();
            else if (panel?.classList.contains('active')) closeComments();
            else if (!searchPanel.hidden) { /* a busca fecha no próprio listener */ }
            else if (tocList && !tocList.classList.contains('hidden')) { setToc(false); tocToggle.focus(); }
        });

        measure();
        onScroll();

        // Abrir direto num capítulo (link com #chapterN)
        if (location.hash && document.getElementById(location.hash.slice(1))) {
            setTimeout(() => goTo(location.hash.slice(1), false), 100);
        }
    });
})();