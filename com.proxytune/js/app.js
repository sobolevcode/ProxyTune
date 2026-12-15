var API_URL = 'http://127.0.0.1:8888';
var MAX_SLOTS = 16;

var btnToggle = document.getElementById('btnToggle');
var btnCaption = document.querySelector('.button-caption');
var ipSpan = document.getElementById('ip-address');
var linkStatusSpan = document.getElementById('linkStatus');
var toastEl = document.getElementById('toast');
var serverItems = document.querySelectorAll('.server-item');
var tvSlotCounter = document.getElementById('tvSlotCounter');
var serverActionsRow = document.getElementById('serverActionsRow');
var btnClear = document.getElementById('btnClearHistory') || document.querySelector('.clear-history');
var btnRefreshSubs = document.getElementById('btnRefreshSubs');

var statusDot = document.getElementById('status-dot');
var statusText = document.getElementById('status-text');
var qrContainer = document.getElementById('qr-container');

var autostartToggle = document.getElementById('autostartToggle');
var autostartBlock = document.getElementById('autostartBlock');
var isAutostartProcessing = false;

var splitRuToggle = document.getElementById('splitRuToggle');
var splitRuBlock = document.getElementById('splitRuBlock');
var isSplitProcessing = false;

var isRunning = false;
var hasLink = false;
var currentLink = '';
var serviceStarted = false;
var lastDrawnIp = '';
var lastStatusSig = '';

var isCheckingStatus = false;
var isRefreshingSubs = false;
var slotSubsCount = 0;

var visibleServerCount = 0;
var linkHistoryCache = [];

function ptFetch(url, options) {
    options = options || {};
    var method = options.method || 'GET';
    var headers = options.headers || null;
    var body = (typeof options.body !== 'undefined') ? options.body : null;
    var timeoutMs = options.timeout || 0;

    if (typeof fetch === 'function') {
        var fetchOpts = { method: method };
        if (headers) fetchOpts.headers = headers;
        if (body !== null) fetchOpts.body = body;

        if (timeoutMs > 0) {
            if (typeof AbortController !== 'undefined') {
                var controller = new AbortController();
                fetchOpts.signal = controller.signal;
                var abortTimer = setTimeout(function() { controller.abort(); }, timeoutMs);
                return fetch(url, fetchOpts).then(function(res) {
                    clearTimeout(abortTimer);
                    return res;
                }, function(err) {
                    clearTimeout(abortTimer);
                    throw err;
                });
            }
            return new Promise(function(resolve, reject) {
                var done = false;
                var t = setTimeout(function() {
                    if (!done) { done = true; reject(new Error('Timeout')); }
                }, timeoutMs);
                fetch(url, fetchOpts).then(function(res) {
                    if (!done) { done = true; clearTimeout(t); resolve(res); }
                }, function(err) {
                    if (!done) { done = true; clearTimeout(t); reject(err); }
                });
            });
        }
        return fetch(url, fetchOpts);
    }

    return new Promise(function(resolve, reject) {
        var xhr = new XMLHttpRequest();
        xhr.open(method, url, true);
        if (timeoutMs > 0) xhr.timeout = timeoutMs;
        if (headers) {
            for (var key in headers) {
                if (Object.prototype.hasOwnProperty.call(headers, key)) {
                    xhr.setRequestHeader(key, headers[key]);
                }
            }
        }
        xhr.onload = function() {
            if (xhr.status === 0) {
                reject(new Error('Network error'));
                return;
            }
            var text = xhr.responseText || '';
            resolve({
                ok: xhr.status >= 200 && xhr.status < 300,
                status: xhr.status,
                text: function() { return Promise.resolve(text); },
                json: function() {
                    return new Promise(function(resJson, rejJson) {
                        try { resJson(JSON.parse(text)); }
                        catch (e) { rejJson(e); }
                    });
                }
            });
        };
        xhr.onerror = function() { reject(new Error('Network error')); };
        xhr.ontimeout = function() { reject(new Error('Timeout')); };
        xhr.onabort = function() { reject(new Error('Aborted')); };
        try {
            xhr.send(body);
        } catch (sendErr) {
            reject(sendErr);
        }
    });
}
window.ptFetch = ptFetch;

window.lunaBridges = [];
function createLunaBridge() {
    if (window.PalmServiceBridge) {
        var bridge = new PalmServiceBridge();
        window.lunaBridges.push(bridge);
        if (window.lunaBridges.length > 5) window.lunaBridges.shift();
        return bridge;
    }
    return null;
}

function wakeUpService() {
    return new Promise(function(resolve) {
        if (serviceStarted) return resolve();
        ptFetch(API_URL + '/status', { timeout: 3000 })
            .then(function() { serviceStarted = true; resolve(); })
            .catch(function() {
                var bridge = createLunaBridge();
                if (bridge) bridge.call('luna://com.proxytune.service/ping', '{}');
                setTimeout(function() { serviceStarted = true; resolve(); }, 1500);
            });
    });
}

function showToast(msg, type) {
    type = type || 'info';
    toastEl.textContent = msg;
    toastEl.className = 'toast ' + type + ' show';
    clearTimeout(toastEl._timeout);
    toastEl._timeout = setTimeout(function() { toastEl.className = 'toast'; }, 5000);
}

function apiCall(endpoint, method, body) {
    method = method || 'GET';
    return new Promise(function(resolve, reject) {
        wakeUpService().then(function() {
            var options = { method: method };
            if (body) {
                options.headers = { 'Content-Type': 'application/json' };
                options.body = JSON.stringify(body);
            }
            ptFetch(API_URL + endpoint, options)
                .then(function(res) { return res.json(); })
                .then(function(data) { resolve(data); })
                .catch(function(e) { reject(e); });
        });
    });
}

function decodeJsonName(jsonStr) {
    try {
        var obj = JSON.parse(jsonStr);
        if (obj && typeof obj === 'object') {
            var r = obj.remarks || obj.remark || (obj.meta && obj.meta.serverDescription);
            if (r && String(r).trim()) {
                var name = String(r).trim();
                return name.length > 45 ? (name.substring(0, 45) + '...') : name;
            }
        }
    } catch (e) {}
    return '[JSON] Конфиг';
}

function decodeVmessName(vmessUrl) {
    try {
        var body = vmessUrl.substring(8).trim();
        var hashIdx = body.indexOf('#');
        if (hashIdx !== -1) body = body.substring(0, hashIdx);
        var clean = body.replace(/[\r\n\s]/g, '').replace(/-/g, '+').replace(/_/g, '/');
        while (clean.length % 4 !== 0) clean += '=';
        var binStr = window.atob(clean);
        var decodedStr = binStr;
        try {
            var hex = '';
            for (var bi = 0; bi < binStr.length; bi++) {
                var code = binStr.charCodeAt(bi).toString(16);
                hex += '%' + (code.length < 2 ? '0' + code : code);
            }
            decodedStr = decodeURIComponent(hex);
        } catch (e1) {}
        var obj = JSON.parse(decodedStr);
        if (obj) {
            if (obj.ps && String(obj.ps).trim()) {
                var ps = String(obj.ps).trim();
                return ps.length > 45 ? (ps.substring(0, 45) + '...') : ps;
            }
            if (obj.add) {
                return 'vmess://' + obj.add + (obj.port ? (':' + obj.port) : '');
            }
        }
    } catch (e) {}
    return null;
}

function formatLinkName(url, customName) {
    try {
        if (!url) return 'Пусто';
        var cleanUrl = url.trim();

        if (cleanUrl.indexOf('{') === 0) {
            if (customName && customName !== cleanUrl) return customName;
            return decodeJsonName(cleanUrl);
        }

        if (cleanUrl.indexOf('[Interface]') !== -1) {
            var matchEndpoint = cleanUrl.match(/Endpoint\s*=\s*([a-zA-Z0-9\.\-\:]+)/i);
            var endpointStr = matchEndpoint ? matchEndpoint[1] : 'Неизвестный сервер';
            var matchKey = cleanUrl.match(/PublicKey\s*=\s*([A-Za-z0-9\+\/]{4})/i);
            var shortKey = matchKey ? matchKey[1] : '???';
            return 'AWG [' + shortKey + '] ' + endpointStr;
        }

        if (customName && customName !== cleanUrl && customName !== 'AmneziaWG Сервер') return customName;

        if (cleanUrl.toLowerCase().indexOf('vmess://') === 0) {
            var vmName = decodeVmessName(cleanUrl);
            if (vmName) return vmName;
        }

        var hashIndex = cleanUrl.lastIndexOf('#');
        if (hashIndex !== -1) {
            var name = cleanUrl.substring(hashIndex + 1);
            try { name = decodeURIComponent(name); } catch (e) {}
            if (name.length > 45) name = name.substring(0, 45) + '...';
            return name;
        }

        var parts = cleanUrl.split('://');
        if (parts.length < 2) {
            var shortStr = cleanUrl.replace(/\n/g, ' ');
            return shortStr.substring(0, 25) + '...';
        }

        var protocol = parts[0].toLowerCase() + '://';
        var rest = parts[1].split('?')[0];
        if (rest.indexOf('@') !== -1) {
            var authSplit = rest.split('@');
            rest = authSplit[authSplit.length - 1];
        }
        rest = rest.split('/')[0];
        return protocol + rest;
    } catch (e) {
        var fallback = (url || '').replace(/\n/g, ' ');
        return fallback ? fallback.substring(0, 25) + '...' : 'Пусто';
    }
}

function findHistoryItemByLink(link) {
    for (var i = 0; i < linkHistoryCache.length; i++) {
        var item = linkHistoryCache[i];
        if (item && typeof item === 'object' && item.link === link) {
            return item;
        }
    }
    return null;
}

function isActionsRowVisible() {
    return !!(serverActionsRow && serverActionsRow.style.display !== 'none');
}

function isRefreshBtnVisible() {
    return !!(isActionsRowVisible() && btnRefreshSubs && btnRefreshSubs.style.display !== 'none');
}

function startVPN() {
    if (isRefreshingSubs) { showToast('Дождитесь завершения обновления подписок', 'info'); return; }
    if (!currentLink) { showToast('Отправьте ссылку с телефона', 'error'); return; }

    if (btnCaption) btnCaption.textContent = 'Запуск...';
    btnToggle.disabled = true;

    apiCall('/start-vpn', 'POST')
        .then(function(data) {
            btnToggle.disabled = false;
            if (data && data.success) {
                isRunning = true;
                var isAwg = currentLink && currentLink.indexOf('[Interface]') !== -1;
                if (isAwg && splitRuToggle && splitRuToggle.checked) {
                    showToast('AmneziaWG запущен (обход РФ-сервисов работает только для Xray)', 'info');
                } else {
                    showToast('VPN запущен!', 'success');
                }
            } else {
                isRunning = false;
                var errMsg = (data && data.error) ? data.error : 'Ошибка запуска';
                showToast(errMsg, 'error');
            }
            lastStatusSig = '';
            updateUI();
        })
        .catch(function() {
            btnToggle.disabled = false;
            isRunning = false;
            showToast('Сервер недоступен', 'error');
            lastStatusSig = '';
            updateUI();
        });
}

function stopVPN() {
    if (btnCaption) btnCaption.textContent = 'Остановка...';
    btnToggle.disabled = true;

    apiCall('/kill-vpn', 'POST')
        .then(function(data) {
            btnToggle.disabled = false;
            if (data && data.success) {
                isRunning = false;
                showToast('VPN отключен', 'info');
            } else {
                showToast((data && data.error) ? data.error : 'Ошибка остановки', 'error');
            }
            lastStatusSig = '';
            updateUI();
        })
        .catch(function() {
            btnToggle.disabled = false;
            showToast('Сервер недоступен', 'error');
            lastStatusSig = '';
            updateUI();
        });
}

function toggleVPN() {
    if (isRunning) stopVPN(); else startVPN();
}

function updateUI() {
    if (statusDot && statusText) {
        if (isRunning) {
            statusDot.className = 'status-dot dot-green';
            statusText.className = 'status-text text-green';
            statusText.innerText = 'Активно';
        } else {
            statusDot.className = 'status-dot dot-red';
            statusText.className = 'status-text text-red';
            statusText.innerText = 'Остановлен';
        }
    }

    if (!btnToggle.disabled) { if (btnCaption) btnCaption.textContent = ''; }
    if (isRunning) { btnToggle.classList.add('active'); } else { btnToggle.classList.remove('active'); }
    if (linkStatusSpan) {
        var activeItem = findHistoryItemByLink(currentLink);
        var customName = activeItem ? activeItem.name : null;
        linkStatusSpan.textContent = hasLink ? formatLinkName(currentLink, customName) : 'Нет';
        linkStatusSpan.className = 'info-value' + (hasLink ? '' : ' off');
    }
}

function checkLinkStatus() {
    if (isCheckingStatus) return;
    isCheckingStatus = true;

    apiCall('/status')
        .then(function(data) {
            isCheckingStatus = false;

            if (!data || data.success === false) {
                return;
            }

            if (data.pendingAction) {
                apiCall('/clear-action', 'POST');
            }

            var incomingSlotSubs = Number(data.slotSubsCount) || 0;

            var sig = JSON.stringify({
                r: !!data.running,
                hl: !!data.hasLink,
                l: data.link || '',
                ip: data.ip || '',
                a: data.autostart,
                s: data.splitRu,
                h: data.history || [],
                ssc: incomingSlotSubs,
                uiR: isRunning,
                cur: currentLink,
                dis: !!btnToggle.disabled,
                uiA: autostartToggle ? !!autostartToggle.checked : false,
                uiS: splitRuToggle ? !!splitRuToggle.checked : false,
                pA: isAutostartProcessing,
                pS: isSplitProcessing,
                pSub: isRefreshingSubs
            });
            if (sig === lastStatusSig) return;
            lastStatusSig = sig;

            slotSubsCount = incomingSlotSubs;

            if (data.hasLink) { hasLink = true; if (data.link) currentLink = data.link; }
            else { hasLink = false; currentLink = ''; }

            if (autostartToggle && typeof data.autostart !== 'undefined' && !isAutostartProcessing) {
                if (autostartToggle.checked !== data.autostart) {
                    autostartToggle.checked = data.autostart;
                }
            }

            if (autostartToggle && autostartBlock) {
                if (data.running) {
                    autostartToggle.disabled = true;
                    autostartBlock.style.opacity = '0.4';
                    autostartBlock.style.pointerEvents = 'none';
                } else {
                    autostartToggle.disabled = false;
                    autostartBlock.style.opacity = '1';
                    autostartBlock.style.pointerEvents = 'auto';
                }
            }

            if (splitRuToggle && typeof data.splitRu !== 'undefined' && !isSplitProcessing) {
                if (splitRuToggle.checked !== data.splitRu) {
                    splitRuToggle.checked = data.splitRu;
                }
            }

            if (splitRuToggle && splitRuBlock) {
                if (data.running) {
                    splitRuToggle.disabled = true;
                    splitRuBlock.style.opacity = '0.4';
                    splitRuBlock.style.pointerEvents = 'none';
                } else {
                    splitRuToggle.disabled = false;
                    splitRuBlock.style.opacity = '1';
                    splitRuBlock.style.pointerEvents = 'auto';
                }
            }

            if (!btnToggle.disabled && data.running !== isRunning) {
                isRunning = data.running;
            }

            if (data.ip) {
                var localUrl = 'http://' + data.ip + ':8888';
                if (ipSpan) ipSpan.textContent = localUrl;

                if (qrContainer) {
                    var qrBox = document.getElementById('qrcode-box');
                    if (qrBox && lastDrawnIp !== data.ip) {
                        qrBox.innerHTML = (typeof makeQrSvg === 'function') ? makeQrSvg(localUrl) : '';
                        lastDrawnIp = data.ip;
                    }
                    qrContainer.style.display = 'block';
                }
            } else {
                lastDrawnIp = '';
                if (ipSpan) ipSpan.textContent = 'Нет сети';
                if (qrContainer) qrContainer.style.display = 'none';
            }

            if (data.history && serverItems) {
                linkHistoryCache = data.history;
                visibleServerCount = Math.min(data.history.length, MAX_SLOTS);
                var hasAnyLink = visibleServerCount > 0;

                if (tvSlotCounter) {
                    tvSlotCounter.textContent = visibleServerCount + '/' + MAX_SLOTS;
                }

                for (var i = 0; i < MAX_SLOTS; i++) {
                    var item = serverItems[i];
                    if (!item) continue;

                    if (data.history[i]) {
                        var historyObj = data.history[i];
                        var linkText = typeof historyObj === 'object' ? historyObj.link : historyObj;
                        var isFav = typeof historyObj === 'object' ? historyObj.fav : false;
                        var customName = typeof historyObj === 'object' ? historyObj.name : null;

                        var displayName = formatLinkName(linkText, customName);
                        if (isFav) displayName = '⭐ ' + displayName;
                        item.textContent = displayName;
                        item.dataset.link = linkText;
                        item.className = 'server-item' + (linkText === currentLink ? ' active' : '');
                        item.style.cursor = 'pointer';
                        item.style.display = '';
                    } else {
                        if (i === 0 && !hasAnyLink) {
                            item.textContent = 'Ожидание конфигурации...';
                            item.className = 'server-item full-width';
                            item.style.cursor = 'default';
                            delete item.dataset.link;
                            item.style.display = '';
                        } else {
                            item.style.display = 'none';
                            item.className = 'server-item';
                            delete item.dataset.link;
                        }
                    }
                }

                if (serverActionsRow) {
                    serverActionsRow.style.display = hasAnyLink ? 'flex' : 'none';
                } else if (btnClear) {
                    btnClear.style.display = hasAnyLink ? '' : 'none';
                }

                if (btnRefreshSubs) {
                    btnRefreshSubs.style.display = (hasAnyLink && slotSubsCount > 0) ? '' : 'none';
                    if (!isRefreshingSubs) {
                        btnRefreshSubs.classList.remove('is-busy');
                        btnRefreshSubs.textContent = 'Обновить подписки';
                    }
                }

                // Если элемент с фокусом скрылся (например, удалили сервер или подписку) — возвращаем фокус на кнопку VPN
                var activeEl = document.activeElement;
                var activeHidden = false;
                if (activeEl && activeEl !== document.body) {
                    if (activeEl.style.display === 'none' || activeEl.disabled) {
                        activeHidden = true;
                    } else if ((activeEl === btnClear || activeEl === btnRefreshSubs) && !isActionsRowVisible()) {
                        activeHidden = true;
                    }
                }
                if (activeHidden && btnToggle && !btnToggle.disabled) {
                    btnToggle.focus();
                }
            }
            updateUI();
        })
        .catch(function() {
            isCheckingStatus = false;
        });
}

if (serverItems) {
    for (var i = 0; i < serverItems.length; i++) {
        (function(index) {
            var item = serverItems[index]; if (!item) return; item.tabIndex = 0;

            item.addEventListener('click', function() {
                if (btnToggle.disabled || isRefreshingSubs) return;

                var clickedLink = item.dataset.link;
                if (!clickedLink) return;

                if (isRunning) {
                    if (clickedLink === currentLink) {
                        stopVPN();
                    } else {
                        btnToggle.disabled = true;
                        apiCall('/set-link', 'POST', { link: clickedLink })
                            .then(function(data) {
                                if (data && data.success) {
                                    currentLink = clickedLink;
                                    stopVPN();
                                } else {
                                    btnToggle.disabled = false;
                                    showToast('Не удалось переключить сервер', 'error');
                                }
                            })
                            .catch(function() {
                                btnToggle.disabled = false;
                                showToast('Сервер недоступен', 'error');
                            });
                    }
                } else {
                    if (clickedLink === currentLink) {
                        startVPN();
                    } else {
                        btnToggle.disabled = true;
                        apiCall('/set-link', 'POST', { link: clickedLink })
                            .then(function(data) {
                                btnToggle.disabled = false;
                                if (data && data.success) {
                                    showToast('Сервер выбран! Нажмите еще раз для запуска.', 'success');
                                    currentLink = clickedLink;
                                    lastStatusSig = '';
                                    checkLinkStatus();
                                } else {
                                    showToast('Не удалось выбрать сервер', 'error');
                                }
                            })
                            .catch(function() {
                                btnToggle.disabled = false;
                                showToast('Сервер недоступен', 'error');
                            });
                    }
                }
            });
            item.addEventListener('keydown', function(e) {
                if (e.keyCode === 13 || e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    item.click();
                }
            });
        })(i);
    }
}

if (btnClear) {
    btnClear.tabIndex = 0;
    btnClear.addEventListener('click', function() {
        if (btnToggle.disabled || isRefreshingSubs) return;
        if (isRunning) { showToast('Остановите VPN перед очисткой', 'error'); return; }
        apiCall('/clear-history', 'POST')
            .then(function() { showToast('История очищена', 'info'); lastStatusSig = ''; checkLinkStatus(); })
            .catch(function() { showToast('Сервер недоступен', 'error'); });
    });
    btnClear.addEventListener('keydown', function(e) {
        if (e.keyCode === 13 || e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            btnClear.click();
        }
    });
}

if (btnRefreshSubs) {
    btnRefreshSubs.tabIndex = 0;
    btnRefreshSubs.addEventListener('click', function() {
        if (btnToggle.disabled || isRefreshingSubs) return;
        if (isRunning) {
            showToast('Остановите VPN перед обновлением подписок', 'error');
            return;
        }
        if (slotSubsCount <= 0) {
            showToast('В слотах нет серверов из подписок', 'info');
            return;
        }

        isRefreshingSubs = true;
        btnRefreshSubs.classList.add('is-busy');
        btnRefreshSubs.textContent = 'Обновление...';
        lastStatusSig = '';

        apiCall('/subs/refresh-slots', 'POST')
            .then(function(data) {
                isRefreshingSubs = false;
                btnRefreshSubs.classList.remove('is-busy');
                btnRefreshSubs.textContent = 'Обновить подписки';

                if (data && data.success) {
                    var failSuffix = (data.failedSubs > 0) ? (' (ошибок: ' + data.failedSubs + ')') : '';
                    if (data.updatedSlots > 0) {
                        showToast('Обновлено подписок: ' + data.refreshedSubs + ' • серверов: ' + data.updatedSlots + failSuffix, 'success');
                    } else if (data.refreshedSubs > 0) {
                        showToast('Подписки проверены (' + data.refreshedSubs + '), изменений нет' + failSuffix, 'info');
                    } else {
                        showToast(data.message || 'В слотах нет серверов из подписок', 'info');
                    }
                } else {
                    showToast((data && data.error) ? data.error : 'Не удалось обновить подписки', 'error');
                }
                lastStatusSig = '';
                checkLinkStatus();
            })
            .catch(function() {
                isRefreshingSubs = false;
                btnRefreshSubs.classList.remove('is-busy');
                btnRefreshSubs.textContent = 'Обновить подписки';
                showToast('Сервер недоступен', 'error');
                lastStatusSig = '';
            });
    });
    btnRefreshSubs.addEventListener('keydown', function(e) {
        if (e.keyCode === 13 || e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            btnRefreshSubs.click();
        }
    });
}

if (autostartToggle) {
    autostartToggle.tabIndex = 0;

    var processToggleAction = function(isEnabled) {
        if (isAutostartProcessing) return;
        isAutostartProcessing = true;

        apiCall('/toggle-autostart', 'POST', { enable: isEnabled })
            .then(function(data) {
                isAutostartProcessing = false;
                if (data && data.success) {
                    showToast(data.enabled ? 'Автозапуск Включен' : 'Автозапуск Отключен', 'success');
                } else {
                    autostartToggle.checked = !isEnabled;
                    showToast((data && data.error) ? data.error : 'Ошибка применения Root-прав', 'error');
                }
                lastStatusSig = '';
            })
            .catch(function() {
                isAutostartProcessing = false;
                autostartToggle.checked = !isEnabled;
                showToast('Ошибка связи с сервером', 'error');
                lastStatusSig = '';
            });
    };

    autostartToggle.addEventListener('change', function(e) {
        if (isAutostartProcessing) {
            e.preventDefault();
            autostartToggle.checked = !e.target.checked;
            return;
        }
        processToggleAction(e.target.checked);
    });

    autostartToggle.addEventListener('keydown', function(e) {
        if (e.keyCode === 13 || e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();

            if (isAutostartProcessing) return;

            autostartToggle.checked = !autostartToggle.checked;
            processToggleAction(autostartToggle.checked);
        }
    });
}

if (splitRuToggle) {
    splitRuToggle.tabIndex = 0;

    var processSplitToggle = function(isEnabled) {
        if (isSplitProcessing) return;
        isSplitProcessing = true;

        apiCall('/toggle-split', 'POST', { enable: isEnabled })
            .then(function(data) {
                isSplitProcessing = false;
                if (data && data.success) {
                    var isAwg = currentLink && currentLink.indexOf('[Interface]') !== -1;
                    if (data.enabled) {
                        if (isAwg) {
                            showToast('РФ-сервисы включены (работает только для Xray, не для AWG)', 'info');
                        } else {
                            showToast('РФ-сервисы напрямую: ВКЛ (' + (data.domainCount || 0) + ' правил)', 'success');
                        }
                    } else {
                        showToast('РФ-сервисы напрямую: ВЫКЛ (весь трафик через VPN)', 'info');
                    }
                } else {
                    splitRuToggle.checked = !isEnabled;
                    showToast((data && data.error) ? data.error : 'Ошибка переключения', 'error');
                }
                lastStatusSig = '';
            })
            .catch(function() {
                isSplitProcessing = false;
                splitRuToggle.checked = !isEnabled;
                showToast('Ошибка связи с сервером', 'error');
                lastStatusSig = '';
            });
    };

    splitRuToggle.addEventListener('change', function(e) {
        if (isSplitProcessing) {
            e.preventDefault();
            splitRuToggle.checked = !e.target.checked;
            return;
        }
        processSplitToggle(e.target.checked);
    });

    splitRuToggle.addEventListener('keydown', function(e) {
        if (e.keyCode === 13 || e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();

            if (isSplitProcessing) return;

            splitRuToggle.checked = !splitRuToggle.checked;
            processSplitToggle(splitRuToggle.checked);
        }
    });
}

// 2D-навигация с пульта по сетке 2×8 и нижней панели кнопок
document.addEventListener('keydown', function(e) {
    if (window.isDiagOpen) return;
    var welcomeModal = document.getElementById('tvWelcomeModal');
    if (welcomeModal && welcomeModal.style.display === 'flex') return;

    var key = e.key;
    var code = e.keyCode;
    var active = document.activeElement;
    if (!active) return;

    var isUp = (key === 'ArrowUp' || code === 38);
    var isDown = (key === 'ArrowDown' || code === 40);
    var isLeft = (key === 'ArrowLeft' || code === 37);
    var isRight = (key === 'ArrowRight' || code === 39);
    if (!isUp && !isDown && !isLeft && !isRight) return;

    // Внутри сетки серверов
    if (active.classList && active.classList.contains('server-item')) {
        e.preventDefault();
        var idx = parseInt(active.dataset.slot, 10);
        if (isNaN(idx)) return;

        if (isLeft) {
            if (idx % 2 === 1 && serverItems[idx - 1]) {
                serverItems[idx - 1].focus();
            }
            return;
        }
        if (isRight) {
            if (idx % 2 === 0 && idx + 1 < visibleServerCount && serverItems[idx + 1]) {
                serverItems[idx + 1].focus();
            }
            return;
        }
        if (isUp) {
            if (idx >= 2 && serverItems[idx - 2]) {
                serverItems[idx - 2].focus();
            } else if (btnToggle) {
                btnToggle.focus();
            }
            return;
        }
        if (isDown) {
            if (idx + 2 < visibleServerCount && serverItems[idx + 2]) {
                serverItems[idx + 2].focus();
            } else if (idx % 2 === 1 && idx + 1 < visibleServerCount && serverItems[idx + 1]) {
                serverItems[idx + 1].focus();
            } else if (isActionsRowVisible()) {
                if (idx % 2 === 1 && isRefreshBtnVisible()) {
                    btnRefreshSubs.focus();
                } else if (btnClear) {
                    btnClear.focus();
                }
            }
            return;
        }
        return;
    }

    // На кнопке «Очистить историю»
    if (active === btnClear) {
        e.preventDefault();
        if (isRight && isRefreshBtnVisible()) {
            btnRefreshSubs.focus();
        } else if (isUp && visibleServerCount > 0) {
            var lastRowLeft = (visibleServerCount % 2 === 0) ? (visibleServerCount - 2) : (visibleServerCount - 1);
            if (lastRowLeft >= 0 && serverItems[lastRowLeft]) {
                serverItems[lastRowLeft].focus();
            } else if (serverItems[visibleServerCount - 1]) {
                serverItems[visibleServerCount - 1].focus();
            }
        }
        return;
    }

    // На кнопке «Обновить подписки»
    if (active === btnRefreshSubs) {
        e.preventDefault();
        if (isLeft && btnClear) {
            btnClear.focus();
        } else if (isUp && visibleServerCount > 0) {
            var lastRowRight = (visibleServerCount % 2 === 0) ? (visibleServerCount - 1) : (visibleServerCount - 2);
            if (lastRowRight >= 0 && serverItems[lastRowRight]) {
                serverItems[lastRowRight].focus();
            } else if (serverItems[visibleServerCount - 1]) {
                serverItems[visibleServerCount - 1].focus();
            }
        }
        return;
    }

    // Если фокус потерялся — возвращаем на кнопку VPN
    if (active === document.body && btnToggle) {
        e.preventDefault();
        btnToggle.focus();
    }
});

document.addEventListener('DOMContentLoaded', function() {
    updateUI();
    if (btnToggle) {
        btnToggle.focus();
        btnToggle.addEventListener('click', toggleVPN);
    }

    wakeUpService().then(function() {
        checkLinkStatus();

        if (autostartToggle) {
            apiCall('/autostart-status').then(function(data) {
                if (data && typeof data.enabled !== 'undefined') {
                    autostartToggle.checked = data.enabled;
                }
            }).catch(function() {});
        }

        if (splitRuToggle) {
            apiCall('/split-status').then(function(data) {
                if (data && typeof data.enabled !== 'undefined') {
                    splitRuToggle.checked = data.enabled;
                }
            }).catch(function() {});
        }

        setInterval(checkLinkStatus, 1000);
    });
});
