// ==================== ТЕМНАЯ / СВЕТЛАЯ ТЕМА ====================
let currentTheme = localStorage.getItem('proxytune_theme') || 'dark';

function applyTheme() {
    const themeBtn = document.getElementById('themeToggle');
    if (currentTheme === 'light') {
        document.body.classList.add('light-theme');
        themeBtn.innerText = '☀️';
    } else {
        document.body.classList.remove('light-theme');
        themeBtn.innerText = '🌙';
    }
}

document.getElementById('themeToggle').addEventListener('click', () => {
    currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('proxytune_theme', currentTheme);
    applyTheme();
});

applyTheme();

// ==================== ОСНОВНОЙ КОД ====================
const btn = document.getElementById('connectBtn');
const statusText = document.getElementById('statusText');
const tvStatusEl = document.getElementById('tvStatus');
const serverListContainer = document.getElementById('serverListContainer');
const slotCounterEl = document.getElementById('slotCounter');
const vlessInput = document.getElementById('vlessInput');
const clearInputBtn = document.getElementById('clearInputBtn');
const splitBtnBadge = document.getElementById('splitBtnBadge');

let isProcessing = false;
let isFetchingStatus = false;

let splitState = {
    enabled: false,
    domainCount: 0,
    customDomains: [],
    disabledDomains: [],
    groups: []
};
let isSplitBusy = false;

vlessInput.addEventListener('input', function() {
    if (this.value.length > 0) {
        clearInputBtn.style.display = 'flex';
    } else {
        clearInputBtn.style.display = 'none';
        this.style.height = '80px';
    }
    this.style.height = 'auto';
    if (this.scrollHeight > 80) {
        this.style.height = Math.min(this.scrollHeight, 250) + 'px';
    } else {
        this.style.height = '80px';
    }
});

clearInputBtn.addEventListener('click', function() {
    vlessInput.value = '';
    clearInputBtn.style.display = 'none';
    vlessInput.style.height = '80px';
    vlessInput.focus();
});

const checkSvg = `<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
const errorSvg = `<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>`;
const trashSvg = `<svg class="icon-md" style="width: 18px; height: 18px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>`;
const copyListSvg = `<svg class="icon-md" style="width: 18px; height: 18px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`;
const pingSvg = `<svg class="icon-md" style="width: 18px; height: 18px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>`;
const pingHistorySvg = `<svg class="icon-md" style="width: 18px; height: 18px;" viewBox="0 0 24 24" fill="#ffffff" stroke="#000000" stroke-width="2" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>`;
const starSvg = `<svg class="icon-md star-btn" style="width: 18px; height: 18px;" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>`;
const dotsSvg = `<svg class="icon-md" style="width: 18px; height: 18px;" viewBox="0 0 24 24" fill="#ffffff"><circle cx="12" cy="12" r="2"></circle><circle cx="12" cy="5" r="2"></circle><circle cx="12" cy="19" r="2"></circle></svg>`;
const closeMenuSvg = `<svg class="icon-md" style="width: 18px; height: 18px;" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;

let isRunning = false;
let isTvConnected = false;
let currentLink = '';
let lastHistoryStr = '';
let lastActiveLink = '';

function showToast(message) {
    const existingToast = document.getElementById('proxyToast');
    if (existingToast) existingToast.remove();
    const toast = document.createElement('div');
    toast.id = 'proxyToast';
    toast.innerHTML = message;

    toast.style.cssText = `position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); background-color: var(--accent-color, #3dd9b8); color: #121926; padding: 16px 24px; border-radius: 12px; font-weight: 700; font-size: 15px; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5); z-index: 10000; opacity: 0; transition: opacity 0.3s ease, transform 0.3s ease; pointer-events: none; max-width: 85vw; white-space: normal; word-wrap: break-word; text-align: center; line-height: 1.4;`;

    document.body.appendChild(toast);
    setTimeout(() => { toast.style.opacity = '1'; }, 10);
    setTimeout(() => { toast.style.opacity = '0'; setTimeout(() => toast.remove(), 300); }, 2500);
}

function robustCopy(text) {
    return new Promise((resolve) => {
        if (navigator.clipboard && window.isSecureContext) {
            navigator.clipboard.writeText(text).then(resolve).catch(() => fallbackCopy(text, resolve));
        } else {
            fallbackCopy(text, resolve);
        }
    });
}

function fallbackCopy(text, callback) {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.opacity = '0';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    try { document.execCommand('copy'); } catch (err) {}
    document.body.removeChild(textArea);
    callback();
}

async function postData(endpoint, data = {}) {
    try {
        const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        const result = await res.json();
        if (!result.success && result.error === 'limit_fav') {
            alert('Нет свободных слотов! Открепите серверы из избранного или очистите историю.');
            return;
        }
        if (!result.success && result.error) {
            showToast('Ошибка: ' + result.error);
            fetchStatus(true);
            return;
        }
        if (result.success && endpoint === '/start-vpn') {
            if (splitState.enabled && currentLink && currentLink.includes('[Interface]')) {
                showToast('AmneziaWG запущен (обход РФ-сервисов работает только для Xray)');
            }
        }
        fetchStatus(true);
    } catch (e) {
        alert('Ошибка связи с телевизором!');
    }
}

function formatLinkName(url) {
    try {
        if (!url) return 'Пусто';
        url = url.trim();
        if (url.indexOf('{') === 0) return '[JSON] Конфиг';
        if (url.indexOf('[Interface]') !== -1) {
            const matchEndpoint = url.match(/Endpoint\s*=\s*([a-zA-Z0-9\.\-\:]+)/i);
            const endpointStr = matchEndpoint ? matchEndpoint[1] : 'Неизвестный сервер';
            const matchKey = url.match(/PublicKey\s*=\s*([A-Za-z0-9\+\/]{4})/i);
            const shortKey = matchKey ? matchKey[1] : '???';
            return 'AWG [' + shortKey + '] ' + endpointStr;
        }
        const hashIndex = url.lastIndexOf('#');
        if (hashIndex !== -1) {
            let name = url.substring(hashIndex + 1);
            try { name = decodeURIComponent(name); } catch (e) {}
            if (name.length > 35) name = name.substring(0, 35) + '...';
            return name;
        }
        const parts = url.split('://');
        if (parts.length < 2) return url.substring(0, 25) + '...';
        const protocol = parts[0].toLowerCase() + '://';
        let rest = parts[1].split('?')[0];
        if (rest.indexOf('@') !== -1) {
            const authSplit = rest.split('@');
            rest = authSplit[authSplit.length - 1];
        }
        rest = rest.split('/')[0];
        return protocol + rest;
    } catch (e) {
        return url ? url.substring(0, 25) + '...' : 'Пусто';
    }
}

function checkPing(link, resultElement, buttonElement) {
    if (buttonElement.style.pointerEvents === 'none') return;
    resultElement.style.display = 'block';
    resultElement.style.color = 'var(--text-muted, #94a3b8)';
    resultElement.innerHTML = '<span style="display:inline-block; animation: spin 1s linear infinite;">↻</span>';
    buttonElement.style.pointerEvents = 'none';
    buttonElement.style.opacity = '0.5';

    fetch('/ping-server', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ link: link })
    })
    .then(res => res.json())
    .then(data => {
        buttonElement.style.pointerEvents = 'auto';
        buttonElement.style.opacity = '1';
        if (data.success) {
            resultElement.innerText = data.ping + ' ms';
            if (data.ping < 150) resultElement.style.color = '#3dd9b8';
            else if (data.ping < 300) resultElement.style.color = '#f59e0b';
            else resultElement.style.color = '#ff6b6b';
        } else {
            resultElement.innerText = 'Err';
            resultElement.style.color = '#ff6b6b';
        }
    })
    .catch(() => {
        buttonElement.style.pointerEvents = 'auto';
        buttonElement.style.opacity = '1';
        resultElement.innerText = 'Err';
        resultElement.style.color = '#ff6b6b';
    });
}

function toggleFavorite(linkText, starElement) {
    starElement.style.pointerEvents = 'none';
    fetch('/toggle-fav', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ link: linkText })
    })
    .then(res => res.json())
    .then(data => {
        starElement.style.pointerEvents = 'auto';
        if (data.success) {
            const svgEl = starElement.querySelector('svg');
            if (data.fav) svgEl.classList.add('active');
            else svgEl.classList.remove('active');
            fetchStatus(true);
        }
    })
    .catch(() => { starElement.style.pointerEvents = 'auto'; });
}

// ==================== РФ-СЕРВИСЫ И СВОИ ДОМЕНЫ ====================
function formatRuleLabel(rule) {
    const s = String(rule || '').replace(/^(domain:|full:|keyword:)/i, '');
    if (s === 'ru' || s === 'su') return '.' + s;
    if (s === 'xn--p1ai') return '.рф';
    return s;
}

function isRuleDisabled(rule) {
    return Array.isArray(splitState.disabledDomains) && splitState.disabledDomains.indexOf(rule) !== -1;
}

function cleanUserDomain(raw) {
    let s = String(raw || '').trim().toLowerCase();
    if (!s) return null;
    s = s.replace(/^(domain:|full:|keyword:)/, '');
    s = s.replace(/^https?:\/\//, '');
    const slashIdx = s.indexOf('/');
    if (slashIdx !== -1) s = s.substring(0, slashIdx);
    const qIdx = s.indexOf('?');
    if (qIdx !== -1) s = s.substring(0, qIdx);
    const colonIdx = s.indexOf(':');
    if (colonIdx !== -1) s = s.substring(0, colonIdx);
    s = s.replace(/^\*\./, '').replace(/^\.+/, '').replace(/\.+$/, '');
    if (!s || s.length > 253) return null;
    if (/\.рф$/.test(s)) return 'TLD_COVERED';
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s)) return null;
    if (/\.ru$/.test(s) && !isRuleDisabled('domain:ru')) return 'TLD_COVERED';
    if (/\.su$/.test(s) && !isRuleDisabled('domain:su')) return 'TLD_COVERED';
    if (/\.xn--p1ai$/.test(s) && !isRuleDisabled('domain:xn--p1ai')) return 'TLD_COVERED';
    return 'domain:' + s;
}

function isInBuiltinGroups(normalizedRule) {
    if (!Array.isArray(splitState.groups)) return false;
    for (let i = 0; i < splitState.groups.length; i++) {
        const list = splitState.groups[i].domains || [];
        if (list.indexOf(normalizedRule) !== -1) return true;
    }
    return false;
}

function applySplitStatusPayload(st) {
    if (!st) return;
    splitState = {
        enabled: !!st.enabled,
        domainCount: st.domainCount || 0,
        customDomains: Array.isArray(st.customDomains) ? st.customDomains : [],
        disabledDomains: Array.isArray(st.disabledDomains) ? st.disabledDomains : [],
        groups: Array.isArray(st.groups) ? st.groups : splitState.groups
    };
}

function updateSplitBadge() {
    if (!splitBtnBadge) return;
    splitBtnBadge.textContent = splitState.enabled ? 'ВКЛ' : 'ВЫКЛ';
    if (splitState.enabled) splitBtnBadge.classList.add('on');
    else splitBtnBadge.classList.remove('on');
}

function renderSplitUI() {
    updateSplitBadge();

    const totalEl = document.getElementById('splitTotalCount');
    const toggleEl = document.getElementById('phoneSplitToggle');
    const switchLabel = document.getElementById('splitSwitchLabel');
    const hintEl = document.getElementById('splitStatusHint');
    const listEl = document.getElementById('customDomainsList');
    const clearBtn = document.getElementById('clearCustomDomainsBtn');
    const summaryTitle = document.getElementById('builtinSummaryTitle');
    const groupsWrap = document.getElementById('builtinGroupsWrap');

    if (totalEl) totalEl.textContent = splitState.domainCount || 0;
    if (toggleEl && !isSplitBusy) toggleEl.checked = !!splitState.enabled;

    if (switchLabel && toggleEl) {
        if (isRunning) {
            switchLabel.classList.add('disabled');
            toggleEl.disabled = true;
        } else {
            switchLabel.classList.remove('disabled');
            toggleEl.disabled = false;
        }
    }

    if (hintEl) {
        if (isRunning) hintEl.textContent = 'Остановите VPN, чтобы переключить режим';
        else hintEl.textContent = splitState.enabled
            ? 'Российские сервисы и ваши домены идут мимо VPN'
            : 'Включите режим, чтобы правила применялись';
    }

    const custom = Array.isArray(splitState.customDomains) ? splitState.customDomains : [];
    if (listEl) {
        listEl.innerHTML = '';
        if (custom.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'split-empty';
            empty.textContent = 'Пока нет добавленных доменов';
            listEl.appendChild(empty);
        } else {
            custom.forEach(rule => {
                const chip = document.createElement('span');
                chip.className = 'split-chip';

                const textSpan = document.createElement('span');
                textSpan.className = 'split-chip-text';
                textSpan.textContent = formatRuleLabel(rule);

                const delBtn = document.createElement('button');
                delBtn.className = 'split-chip-del';
                delBtn.type = 'button';
                delBtn.textContent = '×';
                delBtn.onclick = () => removeCustomDomain(rule);

                chip.appendChild(textSpan);
                chip.appendChild(delBtn);
                listEl.appendChild(chip);
            });
        }
    }

    if (clearBtn) {
        clearBtn.style.display = custom.length > 0 ? 'block' : 'none';
    }

    let builtinTotal = 0;
    let builtinDisabled = 0;
    if (Array.isArray(splitState.groups)) {
        splitState.groups.forEach(g => {
            (g.domains || []).forEach(dom => {
                builtinTotal++;
                if (isRuleDisabled(dom)) builtinDisabled++;
            });
        });
    }

    if (summaryTitle) {
        if (builtinTotal > 0 && builtinDisabled > 0) {
            summaryTitle.textContent = `Встроенная база (${builtinTotal - builtinDisabled}/${builtinTotal})`;
        } else {
            summaryTitle.textContent = 'Встроенная база' + (builtinTotal ? ` (${builtinTotal})` : '');
        }
    }

    if (groupsWrap) {
        const modalBody = document.querySelector('#splitModal .modal-body');
        const prevScroll = modalBody ? modalBody.scrollTop : 0;
        groupsWrap.innerHTML = '';

        if (Array.isArray(splitState.groups) && splitState.groups.length > 0) {
            const tapHint = document.createElement('div');
            tapHint.className = 'split-toggle-hint';
            tapHint.textContent = 'Нажмите на домен, чтобы отключить его (пойдёт через VPN)';
            groupsWrap.appendChild(tapHint);

            splitState.groups.forEach(group => {
                const block = document.createElement('div');
                block.className = 'split-group-block';

                const title = document.createElement('div');
                title.className = 'split-group-title';
                title.textContent = group.name || group.id || '';
                block.appendChild(title);

                const pills = document.createElement('div');
                pills.className = 'split-group-pills';
                (group.domains || []).forEach(dom => {
                    const pill = document.createElement('button');
                    pill.type = 'button';
                    const isOff = isRuleDisabled(dom);
                    pill.className = isOff ? 'split-pill off' : 'split-pill';
                    pill.textContent = formatRuleLabel(dom);
                    pill.onclick = () => toggleBuiltinDomain(dom);
                    pills.appendChild(pill);
                });
                block.appendChild(pills);
                groupsWrap.appendChild(block);
            });

            if (builtinDisabled > 0) {
                const resetBtn = document.createElement('button');
                resetBtn.type = 'button';
                resetBtn.className = 'split-reset-btn';
                resetBtn.textContent = `Включить все стандартные (отключено: ${builtinDisabled})`;
                resetBtn.onclick = () => saveDisabledDomains(
                    [],
                    'Все стандартные домены включены',
                    'Все стандартные домены включены. Перезапустите VPN.'
                );
                groupsWrap.appendChild(resetBtn);
            }
        }

        if (modalBody) modalBody.scrollTop = prevScroll;
    }
}

async function loadSplitStatus() {
    try {
        const res = await fetch('/split-status', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        applySplitStatusPayload(data);
        renderSplitUI();
    } catch (e) {}
}

async function saveCustomDomains(nextList, msgOk, msgRestart) {
    if (isSplitBusy) return;
    isSplitBusy = true;
    const addBtn = document.getElementById('addCustomDomainBtn');
    if (addBtn) addBtn.disabled = true;

    try {
        const res = await fetch('/split-custom', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ domains: nextList })
        });
        const data = await res.json();
        if (data && data.success && data.status) {
            applySplitStatusPayload(data.status);
            renderSplitUI();
            showToast(data.needRestart ? msgRestart : msgOk);
        } else {
            alert((data && data.error) ? data.error : 'Ошибка связи с телевизором!');
        }
    } catch (e) {
        alert('Ошибка связи с телевизором!');
    } finally {
        isSplitBusy = false;
        if (addBtn) addBtn.disabled = false;
    }
}

async function saveDisabledDomains(nextList, msgOk, msgRestart) {
    if (isSplitBusy) return;
    isSplitBusy = true;

    try {
        const res = await fetch('/split-disabled', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ domains: nextList })
        });
        const data = await res.json();
        if (data && data.success && data.status) {
            applySplitStatusPayload(data.status);
            renderSplitUI();
            showToast(data.needRestart ? msgRestart : msgOk);
        } else {
            alert((data && data.error) ? data.error : 'Ошибка связи с телевизором!');
        }
    } catch (e) {
        alert('Ошибка связи с телевизором!');
    } finally {
        isSplitBusy = false;
    }
}

function toggleBuiltinDomain(rule) {
    const current = Array.isArray(splitState.disabledDomains) ? splitState.disabledDomains.slice() : [];
    const idx = current.indexOf(rule);
    const label = formatRuleLabel(rule);

    if (idx === -1) {
        current.push(rule);
        saveDisabledDomains(
            current,
            `${label} отключён (пойдёт через VPN)`,
            `${label} отключён. Перезапустите VPN.`
        );
    } else {
        current.splice(idx, 1);
        saveDisabledDomains(
            current,
            `${label} снова напрямую`,
            `${label} включён. Перезапустите VPN.`
        );
    }
}

function handleAddCustomDomain() {
    const input = document.getElementById('customDomainInput');
    if (!input) return;
    const rawText = input.value.trim();
    if (!rawText) {
        showToast('Введите корректный домен (например: site.tv)');
        return;
    }

    const tokens = rawText.split(/[\s,;]+/).filter(Boolean);
    const current = Array.isArray(splitState.customDomains) ? splitState.customDomains.slice() : [];
    let added = 0;
    let lastReason = null;

    for (let i = 0; i < tokens.length; i++) {
        const cleaned = cleanUserDomain(tokens[i]);
        if (!cleaned) { lastReason = 'invalid'; continue; }
        if (cleaned === 'TLD_COVERED') { lastReason = 'tld'; continue; }
        if (isInBuiltinGroups(cleaned)) {
            lastReason = isRuleDisabled(cleaned) ? 'builtin_disabled' : 'builtin';
            continue;
        }
        if (current.indexOf(cleaned) !== -1) { lastReason = 'dup'; continue; }
        current.push(cleaned);
        added++;
    }

    if (added === 0) {
        if (lastReason === 'tld') showToast('Зоны .ru, .su и .рф уже есть во встроенной базе!');
        else if (lastReason === 'builtin_disabled') showToast('Этот домен отключён во встроенной базе — включите его ниже');
        else if (lastReason === 'builtin') showToast('Этот домен уже есть во встроенной базе!');
        else if (lastReason === 'dup') showToast('Этот домен уже добавлен');
        else showToast('Введите корректный домен (например: site.tv)');
        return;
    }

    input.value = '';
    saveCustomDomains(
        current,
        'Домен добавлен!',
        'Домен добавлен! Перезапустите VPN для применения.'
    );
}

function removeCustomDomain(rule) {
    const next = (splitState.customDomains || []).filter(item => item !== rule);
    saveCustomDomains(
        next,
        'Домен удалён',
        'Домен удалён. Перезапустите VPN для применения.'
    );
}

function openSplitModal() {
    if (!isTvConnected) { alert('Ошибка связи с телевизором!'); return; }
    document.getElementById('splitModal').style.display = 'flex';
    document.body.style.overflow = 'hidden';
    loadSplitStatus();
}

function closeSplitModal() {
    document.getElementById('splitModal').style.display = 'none';
    document.body.style.overflow = '';
}

document.getElementById('openSplitModalBtn').onclick = openSplitModal;
document.getElementById('closeSplitModalBtn').onclick = closeSplitModal;
document.getElementById('splitModal').onclick = (e) => { if (e.target.id === 'splitModal') closeSplitModal(); };
document.getElementById('addCustomDomainBtn').onclick = handleAddCustomDomain;
document.getElementById('customDomainInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        handleAddCustomDomain();
    }
});

document.getElementById('clearCustomDomainsBtn').onclick = () => {
    if (confirm('Удалить все добавленные вручную домены?')) {
        saveCustomDomains(
            [],
            'Свои домены очищены',
            'Свои домены очищены. Перезапустите VPN.'
        );
    }
};

document.getElementById('phoneSplitToggle').addEventListener('change', async (e) => {
    const wantEnable = e.target.checked;
    if (isSplitBusy || isRunning) {
        e.target.checked = !wantEnable;
        return;
    }
    isSplitBusy = true;
    try {
        const res = await fetch('/toggle-split', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enable: wantEnable })
        });
        const data = await res.json();
        if (data && data.success) {
            splitState.enabled = !!data.enabled;
            if (typeof data.domainCount !== 'undefined') splitState.domainCount = data.domainCount;
            renderSplitUI();
            const isAwg = currentLink && currentLink.includes('[Interface]');
            if (data.enabled) {
                showToast(isAwg
                    ? 'РФ-сервисы: ВКЛ (работает только для Xray, не для AWG)'
                    : 'РФ-сервисы напрямую: ВКЛ');
            } else {
                showToast('РФ-сервисы напрямую: ВЫКЛ');
            }
        } else {
            e.target.checked = !wantEnable;
            alert((data && data.error) ? data.error : 'Ошибка связи с телевизором!');
        }
    } catch (err) {
        e.target.checked = !wantEnable;
        alert('Ошибка связи с телевизором!');
    } finally {
        isSplitBusy = false;
    }
});

// ==================== ОПРОС СОСТОЯНИЯ ТВ ====================
async function fetchStatus(forceRender = false) {
    if (isFetchingStatus && !forceRender) return;
    isFetchingStatus = true;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 3000) : null;

    try {
        const res = await fetch('/status', controller
            ? { signal: controller.signal, cache: 'no-store' }
            : { cache: 'no-store' }
        );
        if (timeoutId) clearTimeout(timeoutId);
        if (!res.ok) throw new Error('Network response was not ok');
        const data = await res.json();
        isTvConnected = true;

        tvStatusEl.innerHTML = `${checkSvg} <span>ТВ в сети</span>`;
        tvStatusEl.style.color = '#3dd9b8';
        tvStatusEl.style.borderColor = 'rgba(61, 217, 184, 0.25)';
        tvStatusEl.style.cursor = 'default';

        const prevRunning = isRunning;
        isRunning = data.running;
        currentLink = data.link || '';

        if (typeof data.splitRu !== 'undefined' && !isSplitBusy) {
            const prevEnabled = splitState.enabled;
            splitState.enabled = !!data.splitRu;
            if (typeof data.splitCount !== 'undefined') splitState.domainCount = data.splitCount;
            updateSplitBadge();
            if (document.getElementById('splitModal').style.display === 'flex' && (prevRunning !== isRunning || prevEnabled !== splitState.enabled)) {
                renderSplitUI();
            }
        }

        if (isRunning) {
            document.body.classList.add('connected');
            statusText.innerText = '';
        } else {
            document.body.classList.remove('connected');
            statusText.innerText = '';
        }

        const currentHistoryStr = JSON.stringify(data.history || []);
        const currentActiveLink = data.link || '';

        if (forceRender || currentHistoryStr !== lastHistoryStr || currentActiveLink !== lastActiveLink) {
            lastHistoryStr = currentHistoryStr;
            lastActiveLink = currentActiveLink;
            serverListContainer.innerHTML = '';

            const history = data.history || [];
            slotCounterEl.innerText = `${history.length}/16`;

            if (history.length === 0) {
                const emptyDiv = document.createElement('div');
                emptyDiv.className = 'server-item';
                emptyDiv.style.display = 'flex';
                emptyDiv.style.justifyContent = 'center';
                emptyDiv.style.padding = '15px';
                emptyDiv.innerHTML = `<span class="server-name" style="color: var(--text-muted, #7d8896);">Ожидание конфигурации...</span>`;
                serverListContainer.appendChild(emptyDiv);
            } else {
                for (let i = 0; i < history.length; i++) {
                    const itemDiv = document.createElement('div');
                    itemDiv.className = 'server-item';
                    itemDiv.style.display = 'flex';
                    itemDiv.style.alignItems = 'center';
                    itemDiv.style.justifyContent = 'space-between';
                    itemDiv.style.position = 'relative';
                    itemDiv.style.overflow = 'hidden';

                    const historyObj = history[i];
                    const linkText = typeof historyObj === 'string' ? historyObj : historyObj.link;
                    const isFav = typeof historyObj === 'object' ? historyObj.fav : false;
                    if (linkText === data.link) itemDiv.classList.add('active');

                    itemDiv.style.cursor = 'pointer';

                    itemDiv.onclick = async () => {
                        if (isProcessing) return;

                        if (isRunning) {
                            if (linkText === data.link) {
                                postData('/stop-vpn');
                            } else {
                                isProcessing = true;
                                await fetch('/set-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link: linkText }) });
                                isProcessing = false;
                                postData('/stop-vpn');
                            }
                        } else {
                            if (linkText === data.link) {
                                postData('/start-vpn');
                            } else {
                                isProcessing = true;
                                await fetch('/set-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link: linkText }) });
                                isProcessing = false;
                                showToast('Сервер выбран! Нажми еще раз для запуска.');
                                fetchStatus(true);
                            }
                        }
                    };

                    const leftWrapper = document.createElement('div');
                    leftWrapper.style.display = 'flex';
                    leftWrapper.style.alignItems = 'center';
                    leftWrapper.style.gap = '12px';
                    leftWrapper.style.flex = '1';
                    leftWrapper.style.overflow = 'hidden';

                    const favBtn = document.createElement('span');
                    favBtn.className = 'action-icon';
                    favBtn.style.display = 'flex';
                    favBtn.style.alignItems = 'center';
                    favBtn.innerHTML = starSvg;
                    if (isFav) favBtn.querySelector('svg').classList.add('active');
                    favBtn.onclick = (e) => { e.stopPropagation(); toggleFavorite(linkText, favBtn); };

                    const nameSpan = document.createElement('span');
                    nameSpan.className = 'server-name';
                    nameSpan.style.margin = '0';
                    nameSpan.innerText = formatLinkName(linkText);

                    leftWrapper.appendChild(favBtn);
                    leftWrapper.appendChild(nameSpan);

                    const rightMenuBtn = document.createElement('div');
                    rightMenuBtn.style.display = 'flex';
                    rightMenuBtn.style.alignItems = 'center';

                    const menuBtn = document.createElement('span');
                    menuBtn.className = 'action-icon';
                    menuBtn.innerHTML = dotsSvg;

                    const overlay = document.createElement('div');
                    overlay.className = 'actions-overlay';

                    menuBtn.onclick = (e) => { e.stopPropagation(); overlay.classList.add('show'); };
                    rightMenuBtn.appendChild(menuBtn);

                    const pingResult = document.createElement('span');
                    pingResult.style.fontSize = '12px';
                    pingResult.style.fontWeight = '600';
                    pingResult.style.display = 'none';

                    const pingBtn = document.createElement('span');
                    pingBtn.className = 'action-icon ping-list-btn';
                    pingBtn.innerHTML = pingHistorySvg;
                    pingBtn.onclick = (e) => { e.stopPropagation(); checkPing(linkText, pingResult, pingBtn); };

                    const copyBtn = document.createElement('span');
                    copyBtn.className = 'action-icon copy-list-btn';
                    copyBtn.innerHTML = copyListSvg;
                    copyBtn.onclick = (e) => {
                        e.stopPropagation();
                        robustCopy(linkText).then(() => {
                            copyBtn.innerHTML = checkSvg;
                            copyBtn.style.color = '#3dd9b8';
                            setTimeout(() => { copyBtn.innerHTML = copyListSvg; copyBtn.style.color = ''; }, 1500);
                        });
                    };

                    const delBtn = document.createElement('span');
                    delBtn.className = 'action-icon delete-list-btn';
                    delBtn.innerHTML = trashSvg;
                    delBtn.onclick = (e) => {
                        e.stopPropagation();
                        if (isRunning && linkText === data.link) {
                            alert('Отключите VPN перед удалением активного сервера!');
                            return;
                        }
                        if (confirm('Удалить этот сервер?')) {
                            postData('/delete-link', { link: linkText });
                        }
                    };

                    const closeBtn = document.createElement('span');
                    closeBtn.className = 'action-icon';
                    closeBtn.innerHTML = closeMenuSvg;
                    closeBtn.style.marginLeft = '5px';
                    closeBtn.onclick = (e) => { e.stopPropagation(); overlay.classList.remove('show'); };

                    overlay.appendChild(pingResult);
                    overlay.appendChild(pingBtn);
                    overlay.appendChild(copyBtn);
                    overlay.appendChild(delBtn);
                    overlay.appendChild(closeBtn);

                    itemDiv.appendChild(leftWrapper);
                    itemDiv.appendChild(rightMenuBtn);
                    itemDiv.appendChild(overlay);

                    serverListContainer.appendChild(itemDiv);
                }
            }
        }
    } catch (error) {
        if (timeoutId) clearTimeout(timeoutId);
        isTvConnected = false;
        tvStatusEl.innerHTML = `${errorSvg} <span>Нет связи с ТВ</span>`;
        tvStatusEl.style.color = '#ff6b6b';
        tvStatusEl.style.borderColor = 'rgba(255, 107, 107, 0.2)';
        tvStatusEl.style.cursor = 'default';
    } finally {
        isFetchingStatus = false;
    }
}

// ==================== УПРАВЛЕНИЕ VPN И ОТПРАВКА КОНФИГОВ ====================
btn.onclick = () => {
    if (isProcessing) return;
    if (!isTvConnected) { alert('Ошибка связи с телевизором!'); return; }
    if (!currentLink && !isRunning) { alert('Сначала добавьте конфигурацию!'); return; }
    statusText.innerText = isRunning ? 'Остановка...' : 'Запуск...';
    postData(isRunning ? '/stop-vpn' : '/start-vpn');
};

document.getElementById('sendBtn').onclick = () => {
    if (isProcessing) return;

    const val = document.getElementById('vlessInput').value.trim();
    if (!val) { alert('Вставьте конфигурацию или ссылку!'); return; }

    if (val.includes('[Interface]') && val.includes('[Peer]')) {
        if (!val.match(/Endpoint\s*=\s*[a-zA-Z0-9\.\-\:]+:\d+/i)) {
            alert('⚠️ Ошибка: Конфиг скопирован не полностью!');
            return;
        }
        if (!val.match(/Address\s*=\s*[a-zA-Z0-9\.\-\:]+/i)) {
            alert("⚠️ Ошибка: В конфиге отсутствует параметр 'Address'!");
            return;
        }

        if (isRunning) {
            isProcessing = true;
            fetch('/send-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link: val }) })
            .then(() => {
                isProcessing = false;
                showToast('AmneziaWG добавлен. VPN остановлен.');
                postData('/stop-vpn');
            });
        } else {
            postData('/send-link', { link: val });
            showToast('AmneziaWG добавлен! Нажми еще раз для запуска.');
        }
        document.getElementById('vlessInput').value = '';
        clearInputBtn.style.display = 'none';
        vlessInput.style.height = '80px';
        return;
    }

    const lines = val.split('\n');
    const validLinks = [];

    lines.forEach(line => {
        const cleanLine = line.trim();
        if (cleanLine.startsWith('vless://') || cleanLine.startsWith('trojan://') || cleanLine.startsWith('ss://') || cleanLine.startsWith('socks5://')) {
            let serverName = 'Неизвестный сервер';
            const hashIndex = cleanLine.indexOf('#');
            if (hashIndex !== -1) {
                try { serverName = decodeURIComponent(cleanLine.substring(hashIndex + 1)); }
                catch (e) { serverName = cleanLine.substring(hashIndex + 1); }
            } else {
                serverName = formatLinkName(cleanLine);
            }
            validLinks.push({ name: serverName, link: cleanLine });
        }
    });

    if (validLinks.length > 0) {
        if (validLinks.length === 1) {
            if (isRunning) {
                isProcessing = true;
                fetch('/send-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link: validLinks[0].link }) })
                .then(() => {
                    isProcessing = false;
                    showToast('Сервер выбран. VPN остановлен.');
                    postData('/stop-vpn');
                });
            } else {
                postData('/send-link', { link: validLinks[0].link });
                showToast('Сервер выбран! Нажми еще раз для запуска.');
            }
            document.getElementById('vlessInput').value = '';
        } else {
            showServersModal(validLinks);
            document.getElementById('vlessInput').value = '';
        }
        clearInputBtn.style.display = 'none';
        vlessInput.style.height = '80px';
        return;
    }

    const isUrl = val.startsWith('http://') || val.startsWith('https://');
    const payload = isUrl ? { url: val } : { text: val };

    const btnSend = document.getElementById('sendBtn');
    const originalHTML = btnSend.innerHTML;

    btnSend.innerHTML = `<svg class="icon-md" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg> <span>${isUrl ? 'Загрузка...' : 'Обработка...'}</span>`;
    btnSend.disabled = true;

    fetch('/parse-sub', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    .then(res => res.json())
    .then(data => {
        btnSend.innerHTML = originalHTML;
        btnSend.disabled = false;
        if (data.success && data.links && data.links.length > 0) {
            if (isUrl) localStorage.setItem('proxytune_last_sub_url', val);
            showServersModal(data.links);
            document.getElementById('vlessInput').value = '';
            clearInputBtn.style.display = 'none';
            vlessInput.style.height = '80px';
        } else {
            const errorMsg = data.error || '';
            if (errorMsg.includes('403') || errorMsg.includes('Сбой сети') || errorMsg.includes('Блокировка HTML') || errorMsg.includes('Серверы не найдены')) {
                document.getElementById('smartFallbackLink').href = val;
                document.getElementById('smartFallbackModal').style.display = 'flex';
            } else {
                alert('Ошибка: ' + (errorMsg || 'Неизвестная ошибка парсинга'));
            }
        }
    })
    .catch(() => {
        btnSend.innerHTML = originalHTML;
        btnSend.disabled = false;
        alert('Ошибка связи при загрузке подписки');
    });
};

// ==================== МОДАЛКА ПОДПИСКИ ====================
function showServersModal(links, autoOpen = true) {
    localStorage.setItem('proxytune_sub_links', JSON.stringify(links));
    document.getElementById('subServerCount').innerText = links.length;

    const savedUrl = localStorage.getItem('proxytune_last_sub_url');
    const refreshBtn = document.getElementById('refreshSubBtn');
    refreshBtn.style.display = savedUrl ? 'flex' : 'none';

    const list = document.getElementById('serverList');
    list.innerHTML = '';

    links.forEach(item => {
        const li = document.createElement('li');
        li.className = 'server-item-modal';
        li.style.display = 'flex';
        li.style.justifyContent = 'space-between';
        li.style.alignItems = 'center';

        const nameBlock = document.createElement('div');
        nameBlock.className = 'server-name-modal';
        nameBlock.innerText = item.name;
        nameBlock.style.flex = '1';
        nameBlock.style.overflow = 'hidden';
        nameBlock.style.textOverflow = 'ellipsis';
        nameBlock.style.whiteSpace = 'nowrap';

        nameBlock.onclick = async () => {
            if (isProcessing) return;

            if (isRunning) {
                isProcessing = true;
                await fetch('/send-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link: item.link }) });
                isProcessing = false;
                showToast('Сервер выбран. VPN остановлен.');
                postData('/stop-vpn');
            } else {
                isProcessing = true;
                await fetch('/send-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link: item.link }) });
                isProcessing = false;
                showToast('Сервер выбран! Нажми еще раз для запуска.');
                fetchStatus(true);
            }
        };

        const pingWrapper = document.createElement('div');
        pingWrapper.style.display = 'flex';
        pingWrapper.style.alignItems = 'center';
        pingWrapper.style.gap = '8px';
        pingWrapper.style.marginLeft = '10px';

        const pingResult = document.createElement('span');
        pingResult.style.fontSize = '12px';
        pingResult.style.fontWeight = '600';
        pingResult.style.display = 'none';

        const pingBtn = document.createElement('div');
        pingBtn.innerHTML = pingSvg;
        pingBtn.style.cursor = 'pointer';
        pingBtn.style.color = 'var(--text-muted, #7d8896)';
        pingBtn.style.display = 'flex';
        pingBtn.style.alignItems = 'center';
        pingBtn.onclick = (e) => { e.stopPropagation(); checkPing(item.link, pingResult, pingBtn); };

        pingWrapper.appendChild(pingResult);
        pingWrapper.appendChild(pingBtn);
        li.appendChild(nameBlock);
        li.appendChild(pingWrapper);
        list.appendChild(li);
    });

    document.getElementById('reopenSubBtn').style.display = 'flex';
    if (autoOpen) document.getElementById('subModal').style.display = 'flex';
}

function closeModal() { document.getElementById('subModal').style.display = 'none'; }
document.getElementById('closeModalBtn').onclick = closeModal;
document.getElementById('subModal').onclick = (e) => { if (e.target.id === 'subModal') closeModal(); };
document.getElementById('smartFallbackModal').onclick = (e) => { if (e.target.id === 'smartFallbackModal') e.target.style.display = 'none'; };
document.getElementById('reopenSubBtn').onclick = () => { document.getElementById('subModal').style.display = 'flex'; };

document.getElementById('clearBtn').onclick = () => {
    if (isProcessing) return;
    if (isRunning) { alert('Сначала отключите VPN!'); return; }
    if (confirm('Очистить историю? (Избранные сервера не удалятся)')) {
        postData('/clear-history');
    }
};

document.getElementById('refreshSubBtn').onclick = () => {
    const savedUrl = localStorage.getItem('proxytune_last_sub_url');
    if (!savedUrl) return;

    const refreshBtn = document.getElementById('refreshSubBtn');
    const icon = refreshBtn.querySelector('svg');
    icon.classList.add('spin-anim');
    refreshBtn.classList.add('disabled');

    fetch('/parse-sub', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: savedUrl }) })
    .then(res => res.json())
    .then(data => {
        icon.classList.remove('spin-anim');
        refreshBtn.classList.remove('disabled');
        if (data.success && data.links && data.links.length > 0) {
            const oldLinksStr = localStorage.getItem('proxytune_sub_links') || '[]';
            const newLinksStr = JSON.stringify(data.links);
            if (oldLinksStr === newLinksStr) {
                showToast('Подписка актуальна (изменений нет)');
            } else {
                showServersModal(data.links, true);
                showToast('Подписка успешно обновлена!');
            }
        } else {
            alert('Ошибка обновления: ' + (data.error || 'Серверы не найдены'));
        }
    })
    .catch(() => {
        icon.classList.remove('spin-anim');
        refreshBtn.classList.remove('disabled');
        alert('Ошибка связи при обновлении подписки');
    });
};

// ==================== ДИАГНОСТИКА ====================
function startDiagnostics() {
    const container = document.getElementById('diagResultContainer');
    const logBox = document.getElementById('diagLogText');
    const startBtn = document.getElementById('diagStartBtn');

    container.style.display = 'block';
    logBox.value = 'Загрузка... Подождите около 5-10 секунд.';
    startBtn.style.opacity = '0.5';
    startBtn.style.pointerEvents = 'none';

    fetch('/run-diagnostics')
    .then(res => res.json())
    .then(data => {
        startBtn.style.opacity = '1';
        startBtn.style.pointerEvents = 'auto';
        logBox.value = data.success ? data.log : 'Ошибка сервера при сборе логов.';
    })
    .catch(err => {
        startBtn.style.opacity = '1';
        startBtn.style.pointerEvents = 'auto';
        logBox.value = 'Ошибка сети: ' + err;
    });
}

function copyDiagnostics() {
    const logBox = document.getElementById('diagLogText');
    const copyBtn = document.getElementById('diagCopyBtn');
    logBox.select();
    logBox.setSelectionRange(0, 99999);
    try {
        document.execCommand('copy');
        const originalHTML = copyBtn.innerHTML;
        copyBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width: 18px; height: 18px;"><polyline points="20 6 9 17 4 12"></polyline></svg> <span>Скопировано!</span>`;
        copyBtn.style.background = '#2e7d32';
        setTimeout(() => {
            copyBtn.innerHTML = originalHTML;
            copyBtn.style.background = 'var(--bg-card-element, #09131b)';
        }, 2500);
    } catch (err) {
        alert('Не удалось скопировать.');
    }
}

try {
    const savedLinks = localStorage.getItem('proxytune_sub_links');
    if (savedLinks) {
        const parsedLinks = JSON.parse(savedLinks);
        if (Array.isArray(parsedLinks) && parsedLinks.length > 0) showServersModal(parsedLinks, false);
    }
} catch (e) {}

// ==================== ПОСЛЕДОВАТЕЛЬНЫЙ ОПРОС И ДИНАМИЧЕСКИЕ ССЫЛКИ ====================
let pollTimer = null;
async function pollStatus(forceRender = false) {
    clearTimeout(pollTimer);
    await fetchStatus(forceRender);
    pollTimer = setTimeout(() => pollStatus(false), 1000);
}
pollStatus(true);

const CONFIG_URLS = [
    'https://raw.githubusercontent.com/sobolevcode/support-promo/refs/heads/main/config.json',
    'https://gitverse.ru/api/repos/SobolevCode/support-promo/raw/branch/master/config.json'
];

function tryFetchConfig(index) {
    if (index >= CONFIG_URLS.length) return;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 3000) : null;

    fetch(CONFIG_URLS[index], controller ? { signal: controller.signal } : {})
        .then(res => {
            if (timer) clearTimeout(timer);
            if (!res.ok) throw new Error('Ошибка ' + res.status);
            return res.json();
        })
        .then(data => {
            const donateBtn = document.getElementById('dynamicActionBtn');
            const donateMainText = document.getElementById('btnMainText');
            const donateSubText = document.getElementById('btnSubText');

            if (donateBtn && data.donate_url) {
                donateBtn.href = data.donate_url;
                if (data.btn_text && donateMainText) donateMainText.innerHTML = data.btn_text;
                if (data.donate_subtext && donateSubText) donateSubText.innerHTML = data.donate_subtext;
            }

            const promoBtn = document.getElementById('promoActionBtn');
            const promoMainText = document.getElementById('promoMainText');
            const promoSubText = document.getElementById('promoSubText');

            if (promoBtn && data.promo_url && data.promo_url.trim() !== '') {
                promoBtn.href = data.promo_url;
                if (data.promo_text && promoMainText) promoMainText.innerHTML = data.promo_text;
                if (data.promo_subtext && promoSubText) promoSubText.innerHTML = data.promo_subtext;
                promoBtn.style.display = 'flex';
            }
        })
        .catch(() => {
            if (timer) clearTimeout(timer);
            tryFetchConfig(index + 1);
        });
}

tryFetchConfig(0);

// ==================== ИМПОРТ ФАЙЛОВ КОНФИГУРАЦИИ ====================
const fileUploader = document.getElementById('fileUploader');
const importFileBtn = document.getElementById('importFileBtn');

if (importFileBtn && fileUploader) {
    importFileBtn.addEventListener('click', () => {
        fileUploader.click();
    });

    fileUploader.addEventListener('change', function(e) {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = function(evt) {
            vlessInput.value = evt.target.result;
            vlessInput.dispatchEvent(new Event('input'));
            document.getElementById('sendBtn').click();
        };
        reader.readAsText(file);

        this.value = '';
    });
}