'use strict';

var fs = require('fs');
var http = require('http');
var https = require('https');
var cp = require('child_process');
var exec = cp.exec;
var execFile = cp.execFile;
var urlModule = require('url');
var os = require('os');
var net = require('net');
var zlib = require('zlib');
var crypto = require('crypto');

var parsers = require('./lib/parsers');
var xrayConfig = require('./lib/xray_config');
var createVpnScripts = require('./lib/vpn_scripts').createVpnScripts;
var createSplitRules = require('./lib/split_rules').createSplitRules;

try {
    var v8 = require('v8');
    v8.setFlagsFromString('--max-old-space-size=32');
} catch (e) {}

var APP_ID = 'com.proxytune';
var SERVICE_ID = 'com.proxytune.service';
var MAX_HISTORY = 16;

var BASE_PATH = __dirname;
var IS_ROOT_PROCESS = (typeof process.getuid === 'function') && (process.getuid() === 0);

var arch = os.arch();
var xrayExec = (arch === 'arm64' || arch === 'aarch64') ? 'xray-arm64' : 'xray-arm';
var awgGoExec = (arch === 'arm64' || arch === 'aarch64') ? 'amneziawg-go-arm64' : 'amneziawg-go-arm';
var awgToolExec = (arch === 'arm64' || arch === 'aarch64') ? 'awg-arm64' : 'awg-arm';

var BIN_XRAY = BASE_PATH + '/bin/' + xrayExec;
var BIN_AWG_GO = BASE_PATH + '/bin/' + awgGoExec;
var BIN_AWG_TOOL = BASE_PATH + '/bin/' + awgToolExec;
var MODERN_CURL = BASE_PATH + '/bin/curl-modern';

var RUNTIME_PATH = '/tmp/proxytune_data';
var SAVE_PATH = BASE_PATH + '/save_data';

var CONFIG_PATH = RUNTIME_PATH + '/config.json';
var RUNTIME_CONFIG_PATH = RUNTIME_PATH + '/config.runtime.json';
var AWG_CONFIG_PATH = RUNTIME_PATH + '/awg.conf';
var LINK_FILE = SAVE_PATH + '/current_link.txt';
var HISTORY_FILE = SAVE_PATH + '/history.json';
var HWID_FILE = SAVE_PATH + '/hwid.txt';
var PARSE_ERROR_LOG = RUNTIME_PATH + '/parse_error.log';

var RUN_FLAG = RUNTIME_PATH + '/running';
var START_SCRIPT = RUNTIME_PATH + '/start_vpn.sh';
var STOP_SCRIPT = RUNTIME_PATH + '/stop_vpn.sh';
var WATCHDOG_SCRIPT = RUNTIME_PATH + '/watchdog.sh';
var WATCHDOG_PID_FILE = RUNTIME_PATH + '/watchdog.pid';
var PID_FILE = RUNTIME_PATH + '/xray.pid';
var START_LOG = RUNTIME_PATH + '/startup.log';
var DIE_FLAG = RUNTIME_PATH + '/die';
var IPV6_BACKUP_FILE = RUNTIME_PATH + '/ipv6-before';
var ENDPOINT_ROUTE_FILE = RUNTIME_PATH + '/endpoint-route';

var INIT_D_SCRIPT = '/var/lib/webosbrew/init.d/99-proxytune';
var AUTOSTART_FLAG = SAVE_PATH + '/autostart_enabled.txt';

var splitRules = createSplitRules({
    SAVE_PATH: SAVE_PATH
});

var vpnScripts = createVpnScripts({
    xrayExec: xrayExec,
    awgGoExec: awgGoExec,
    BIN_XRAY: BIN_XRAY,
    BIN_AWG_GO: BIN_AWG_GO,
    BIN_AWG_TOOL: BIN_AWG_TOOL,
    RUNTIME_PATH: RUNTIME_PATH,
    CONFIG_PATH: CONFIG_PATH,
    RUNTIME_CONFIG_PATH: RUNTIME_CONFIG_PATH,
    AWG_CONFIG_PATH: AWG_CONFIG_PATH,
    RUN_FLAG: RUN_FLAG,
    START_SCRIPT: START_SCRIPT,
    WATCHDOG_SCRIPT: WATCHDOG_SCRIPT,
    WATCHDOG_PID_FILE: WATCHDOG_PID_FILE,
    PID_FILE: PID_FILE,
    START_LOG: START_LOG,
    DIE_FLAG: DIE_FLAG,
    IPV6_BACKUP_FILE: IPV6_BACKUP_FILE,
    ENDPOINT_ROUTE_FILE: ENDPOINT_ROUTE_FILE,
    getSplitDomains: splitRules.getEffectiveDomains
});

var hasLink = false;
var currentLink = '';
var linkHistory = [];
var pendingAction = '';
var isBusy = false;
var deviceHwid = '';

function shellQuote(s) {
    return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function sendJson(res, statusCode, obj) {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
}

// === ВЫПОЛНЕНИЕ ROOT-КОМАНД (напрямую при uid=0, через luna-send-pub на webOS 6..26) ===
function execRoot(command, callback, customTimeout) {
    var timeoutMs = customTimeout || 45000;

    if (IS_ROOT_PROCESS) {
        exec(command, { timeout: timeoutMs, maxBuffer: 1048576 }, function(err, stdout, stderr) {
            if (err) {
                return callback(new Error((stderr || err.message || 'Ошибка выполнения команды').trim()));
            }
            callback(null, stdout || '');
        });
        return;
    }

    var payload = JSON.stringify({ command: command });
    execFile(
        '/usr/bin/luna-send-pub',
        ['-n', '1', 'luna://org.webosbrew.hbchannel.service/exec', payload],
        { timeout: timeoutMs, maxBuffer: 1048576 },
        function(err, stdout, stderr) {
            var raw = (stdout || '').trim();
            var reply = null;
            try {
                var firstBrace = raw.indexOf('{');
                var lastBrace = raw.lastIndexOf('}');
                if (firstBrace !== -1 && lastBrace > firstBrace) {
                    reply = JSON.parse(raw.substring(firstBrace, lastBrace + 1));
                }
            } catch (_) {}

            if (!reply) {
                var detail = (stderr || raw || (err && err.message) || 'timeout').trim();
                if (detail.length > 120) detail = detail.substring(0, 120) + '...';
                return callback(new Error('Root-служба HBC не отвечает (' + detail + ')'));
            }
            if (err || reply.returnValue !== true) {
                return callback(new Error(reply.errorText || (err && err.message) || 'Root-служба отклонила команду'));
            }
            callback(null, reply.stdoutString || '');
        }
    );
}

// === ПОДГОТОВКА КАТАЛОГОВ И ПРАВ ДО СТАРТА СЛУЖБЫ (БЕЗ БЛОКИРОВКИ UI) ===
function ensureStorageAndStart(onReady) {
    if (IS_ROOT_PROCESS) {
        if (!fs.existsSync(RUNTIME_PATH)) { try { fs.mkdirSync(RUNTIME_PATH, 448); } catch (e) {} }
        if (!fs.existsSync(SAVE_PATH)) { try { fs.mkdirSync(SAVE_PATH, 448); } catch (e) {} }
        try { fs.chmodSync(MODERN_CURL, 493); } catch (e) {}
        return onReady();
    }

    var uid = (typeof process.getuid === 'function') ? process.getuid() : 0;
    var gid = (typeof process.getgid === 'function') ? process.getgid() : 0;
    var paths = shellQuote(SAVE_PATH) + ' ' + shellQuote(RUNTIME_PATH);
    var cmds = [
        'mkdir -p ' + paths + ' && chown ' + uid + ':' + gid + ' ' + paths + ' && chmod 700 ' + paths
    ];

    var saveFiles = ['current_link.txt', 'history.json', 'hwid.txt', 'autostart_enabled.txt', 'split_config.json'];
    for (var i = 0; i < saveFiles.length; i++) {
        var sf = shellQuote(SAVE_PATH + '/' + saveFiles[i]);
        cmds.push('if [ -f ' + sf + ' ] && [ ! -L ' + sf + ' ]; then chown ' + uid + ':' + gid + ' ' + sf + ' && chmod 600 ' + sf + '; fi');
    }

    var runtimeFiles = ['config.json', 'awg.conf', 'start_vpn.sh', 'stop_vpn.sh', 'watchdog.sh', 'toggle_autostart.sh', '99-proxytune.sh', 'parse_error.log'];
    for (var j = 0; j < runtimeFiles.length; j++) {
        var rf = shellQuote(RUNTIME_PATH + '/' + runtimeFiles[j]);
        cmds.push('if [ -f ' + rf + ' ] && [ ! -L ' + rf + ' ]; then chown ' + uid + ':' + gid + ' ' + rf + ' && chmod 600 ' + rf + '; fi');
    }

    cmds.push('chmod 755 ' + shellQuote(MODERN_CURL) + ' 2>/dev/null || true');

    execRoot(cmds.join('; '), function() {
        if (!fs.existsSync(RUNTIME_PATH)) { try { fs.mkdirSync(RUNTIME_PATH, 448); } catch (e) {} }
        if (!fs.existsSync(SAVE_PATH)) { try { fs.mkdirSync(SAVE_PATH, 448); } catch (e) {} }
        try { fs.chmodSync(MODERN_CURL, 493); } catch (e) {}
        onReady();
    }, 5000);
}

function findLinkIndex(linkStr) {
    for (var i = 0; i < linkHistory.length; i++) {
        if (linkHistory[i].link === linkStr) return i;
    }
    return -1;
}

// === ОСНОВНАЯ ИНИЦИАЛИЗАЦИЯ СЛУЖБЫ И HTTP-СЕРВЕРА ===
function initAndListen() {
    // 1. HWID
    if (fs.existsSync(HWID_FILE)) {
        try { deviceHwid = fs.readFileSync(HWID_FILE, 'utf8').trim(); } catch (e) {}
    }
    if (!deviceHwid || deviceHwid.length < 10) {
        var mac = '00:00:00:00:00:00';
        try {
            var ifaces = os.networkInterfaces();
            for (var dev in ifaces) {
                for (var i = 0; i < ifaces[dev].length; i++) {
                    if (!ifaces[dev][i].internal && ifaces[dev][i].mac && ifaces[dev][i].mac !== '00:00:00:00:00:00') {
                        mac = ifaces[dev][i].mac;
                        break;
                    }
                }
                if (mac !== '00:00:00:00:00:00') break;
            }
        } catch (e) {}

        var rawHash = crypto.createHash('md5').update(mac + 'ProxyTuneHWID').digest('hex');
        deviceHwid = rawHash.substring(0, 8) + '-' + rawHash.substring(8, 12) + '-' +
                     rawHash.substring(12, 16) + '-' + rawHash.substring(16, 20) + '-' +
                     rawHash.substring(20, 32);
        try { fs.writeFileSync(HWID_FILE, deviceHwid); } catch (e) {}
    }

    // 2. Watchdog
    vpnScripts.writeWatchdog();

    // 3. Загрузка сохранённой ссылки и истории
    if (fs.existsSync(LINK_FILE)) {
        try {
            currentLink = fs.readFileSync(LINK_FILE, 'utf8').trim();
            if (currentLink) {
                hasLink = true;
                var bootOutbound = parsers.UniversalParser(currentLink);
                if (bootOutbound && bootOutbound.type !== 'amneziawg') {
                    fs.writeFileSync(CONFIG_PATH, JSON.stringify(xrayConfig.generateXrayConfig(bootOutbound, false, splitRules.getEffectiveDomains()), null, 2));
                }
            }
        } catch (e) {}
    }

    if (fs.existsSync(HISTORY_FILE)) {
        try {
            var parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
            if (!Array.isArray(parsed)) parsed = [];
            linkHistory = [];
            for (var hi = 0; hi < parsed.length; hi++) {
                if (typeof parsed[hi] === 'string') { linkHistory.push({ link: parsed[hi], fav: false }); }
                else if (parsed[hi] && parsed[hi].link) { linkHistory.push(parsed[hi]); }
            }
            if (linkHistory.length > MAX_HISTORY) {
                linkHistory = linkHistory.slice(0, MAX_HISTORY);
            }
        } catch (e) { linkHistory = []; }
    }

    // 4. Регистрация webOS-сервиса
    try {
        var Service = require('webos-service');
        var service = new Service(SERVICE_ID);
        if (service.activityManager) service.activityManager.idleTimeout = 31536000000;
        process.exit = function() {};

        service.register('ping', function(message) { message.respond({ returnValue: true, msg: 'Pong!' }); });

        service.register('autostart', function(message) {
            message.respond({ returnValue: true, msg: 'Autostart initiated' });

            if (fs.existsSync(LINK_FILE)) {
                var savedLink = fs.readFileSync(LINK_FILE, 'utf8').trim();
                if (savedLink) {
                    vpnScripts.prepareStartScript(savedLink, function(err, cmd) {
                        if (!err && cmd) {
                            execRoot(cmd, function() {});
                        }
                    });
                }
            }
        });
    } catch (e) {}

    // 5. HTTP API-сервер
    var server = http.createServer(function(req, res) {
        var origin = req.headers && req.headers.origin;
        if (
            origin &&
            origin !== 'null' &&
            !/^file:/.test(origin) &&
            !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) &&
            origin !== 'http://' + req.headers.host
        ) {
            res.writeHead(403);
            res.end('Forbidden origin');
            return;
        }

        res.setHeader('Access-Control-Allow-Origin', origin || '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
        if (req.method === 'OPTIONS') { res.writeHead(200); res.end(); return; }

        if (req.method === 'GET' && req.url === '/autostart-status') {
            sendJson(res, 200, { enabled: fs.existsSync(AUTOSTART_FLAG) });
            return;
        }

        if (req.method === 'POST' && req.url === '/toggle-autostart') {
            var bodyAuto = ''; req.on('data', function(c) { bodyAuto += c; });
            req.on('end', function() {
                try {
                    var data = JSON.parse(bodyAuto);
                    var cmdScript = RUNTIME_PATH + '/toggle_autostart.sh';
                    var cmds = [];
                    cmds.push('#!/bin/sh');

                    if (data.enable) {
                        var scriptContent = '#!/bin/sh\n' +
                            '(\n' +
                            '    count=0\n' +
                            '    while [ $count -lt 30 ]; do\n' +
                            '        if ping -c 1 -W 1 8.8.8.8 > /dev/null 2>&1 || ping -c 1 -W 1 1.1.1.1 > /dev/null 2>&1; then\n' +
                            '            break\n' +
                            '        fi\n' +
                            '        sleep 2\n' +
                            '        count=$((count+1))\n' +
                            '    done\n' +
                            '    sleep 3\n' +
                            '    /usr/bin/luna-send -n 1 -a ' + APP_ID + ' luna://' + SERVICE_ID + '/autostart \'{}\' > /dev/null 2>&1\n' +
                            ') &\n';

                        fs.writeFileSync(RUNTIME_PATH + '/99-proxytune.sh', scriptContent);

                        cmds.push('mkdir -p /var/lib/webosbrew/init.d 2>/dev/null || true');
                        cmds.push('cp ' + RUNTIME_PATH + '/99-proxytune.sh ' + INIT_D_SCRIPT);
                        cmds.push('chmod 755 ' + INIT_D_SCRIPT);
                    } else {
                        cmds.push('rm -f ' + INIT_D_SCRIPT);
                    }

                    fs.writeFileSync(cmdScript, cmds.join('\n'));
                    try { fs.chmodSync(cmdScript, 493); } catch (ce) {}

                    execRoot('sh ' + cmdScript, function(err) {
                        if (err) return sendJson(res, 400, { success: false, error: err.message });
                        try {
                            if (data.enable) {
                                fs.writeFileSync(AUTOSTART_FLAG, '1');
                            } else {
                                if (fs.existsSync(AUTOSTART_FLAG)) fs.unlinkSync(AUTOSTART_FLAG);
                            }
                        } catch (flagErr) {}
                        sendJson(res, 200, { success: true, enabled: data.enable });
                    });
                } catch (e) {
                    sendJson(res, 400, { success: false });
                }
            });
            return;
        }

        if (req.method === 'GET' && req.url === '/split-status') {
            sendJson(res, 200, splitRules.getStatus());
            return;
        }

        if (req.method === 'POST' && req.url === '/toggle-split') {
            var bodySplit = ''; req.on('data', function(c) { bodySplit += c; });
            req.on('end', function() {
                try {
                    if (fs.existsSync(RUN_FLAG)) {
                        return sendJson(res, 400, { success: false, error: 'Остановите VPN перед изменением настроек' });
                    }
                    var data = JSON.parse(bodySplit || '{}');
                    var st = splitRules.setEnabled(!!data.enable);
                    sendJson(res, 200, {
                        success: true,
                        enabled: st.enabled,
                        version: st.version,
                        domainCount: st.domainCount
                    });
                } catch (e) {
                    sendJson(res, 400, { success: false, error: e.message });
                }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/split-custom') {
            var bodyCustom = ''; req.on('data', function(c) { bodyCustom += c; });
            req.on('end', function() {
                try {
                    var data = JSON.parse(bodyCustom || '{}');
                    var st = splitRules.setCustomDomains(Array.isArray(data.domains) ? data.domains : []);
                    sendJson(res, 200, {
                        success: true,
                        status: st,
                        needRestart: fs.existsSync(RUN_FLAG)
                    });
                } catch (e) {
                    sendJson(res, 400, { success: false, error: e.message });
                }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/split-disabled') {
            var bodyDisabled = ''; req.on('data', function(c) { bodyDisabled += c; });
            req.on('end', function() {
                try {
                    var data = JSON.parse(bodyDisabled || '{}');
                    var st = splitRules.setDisabledDomains(Array.isArray(data.domains) ? data.domains : []);
                    sendJson(res, 200, {
                        success: true,
                        status: st,
                        needRestart: fs.existsSync(RUN_FLAG)
                    });
                } catch (e) {
                    sendJson(res, 400, { success: false, error: e.message });
                }
            });
            return;
        }

        if (req.method === 'GET' && req.url === '/') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            try { var html = fs.readFileSync(BASE_PATH + '/phone.html', 'utf8'); res.end(html); }
            catch (e) { res.writeHead(404); res.end('Not found'); }
            return;
        }
        if (req.method === 'GET' && req.url === '/css/phone.css') {
            try { var css = fs.readFileSync(BASE_PATH + '/css/phone.css', 'utf8'); res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' }); res.end(css); }
            catch (e) { res.writeHead(404); res.end(''); }
            return;
        }
        if (req.method === 'GET' && req.url === '/js/phone.js') {
            try { var js = fs.readFileSync(BASE_PATH + '/js/phone.js', 'utf8'); res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' }); res.end(js); }
            catch (e) { res.writeHead(404); res.end(''); }
            return;
        }
        if (req.method === 'GET' && req.url === '/help.png') {
            try { var img = fs.readFileSync(BASE_PATH + '/help.png'); res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(img); }
            catch (e) { res.writeHead(404); res.end(''); }
            return;
        }

        if (req.method === 'GET' && req.url === '/status') {
            var isRunning = fs.existsSync(RUN_FLAG);
            var tvIp = '';
            var isAutoEnabled = fs.existsSync(AUTOSTART_FLAG);
            var splitStat = splitRules.getStatus();

            try {
                var interfaces = os.networkInterfaces();
                for (var devName in interfaces) {
                    if (devName === 'lo' || devName === 'tun0' || devName === 'awg0') continue;
                    var iface = interfaces[devName];
                    for (var ii = 0; ii < iface.length; ii++) {
                        var alias = iface[ii];
                        if ((alias.family === 'IPv4' || alias.family === 4) && alias.address !== '127.0.0.1' && !alias.internal) { tvIp = alias.address; break; }
                    }
                    if (tvIp) break;
                }
            } catch (e) {}

            sendJson(res, 200, {
                hasRoot: true,
                running: isRunning,
                hasLink: hasLink,
                link: currentLink,
                ip: tvIp,
                history: linkHistory,
                pendingAction: pendingAction,
                autostart: isAutoEnabled,
                splitRu: splitStat.enabled,
                splitVersion: splitStat.version,
                splitCount: splitStat.domainCount
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/parse-sub') {
            var bodySub = ''; req.on('data', function(c) { bodySub += c; });
            req.on('end', function() {
                function sendParseError(resObj, errorText) {
                    try { fs.writeFileSync(PARSE_ERROR_LOG, 'TIME: ' + new Date().toISOString() + '\nERROR: ' + errorText + '\n'); } catch (e) {}
                    sendJson(resObj, 400, { success: false, error: errorText });
                }

                try {
                    var data = JSON.parse(bodySub);

                    function processText(textResponse) {
                        try {
                            var text = textResponse.trim();
                            var validLinks = [];

                            if (text.indexOf('<') === 0 || text.toLowerCase().indexOf('<!doctype') === 0) {
                                var snippet = text.substring(0, 100).replace(/</g, '[').replace(/>/g, ']').replace(/\n/g, ' ');
                                sendParseError(res, 'Блокировка HTML: ' + snippet + '...');
                                return;
                            }

                            var isJsonProcessed = false;

                            if (text.indexOf('{') === 0 || text.indexOf('[') === 0) {
                                try {
                                    var parsedJson = JSON.parse(text);
                                    if (parsedJson.links && Array.isArray(parsedJson.links)) {
                                        for (var m = 0; m < parsedJson.links.length; m++) {
                                            var lStr = parsedJson.links[m];
                                            if (typeof lStr === 'string' && /(vless|trojan|ss|socks5):\/\//i.test(lStr)) {
                                                var nL = 'Сервер ' + (validLinks.length + 1);
                                                var hL = lStr.indexOf('#');
                                                if (hL !== -1) { try { nL = decodeURIComponent(lStr.substring(hL + 1)); } catch (e) {} }
                                                var existsL = false;
                                                for (var jl = 0; jl < validLinks.length; jl++) { if (validLinks[jl].link === lStr) { existsL = true; break; } }
                                                if (!existsL) validLinks.push({ name: nL, link: lStr });
                                                if (validLinks.length >= 1000) break;
                                            }
                                        }
                                        if (validLinks.length > 0) isJsonProcessed = true;
                                    } else {
                                        var jsonArray = parsers.expandJsonProfiles(parsedJson);
                                        for (var k = 0; k < jsonArray.length; k++) {
                                            var generatedUri = parsers.convertJsonToUri(jsonArray[k]);
                                            if (generatedUri) {
                                                var nameJson = 'JSON Сервер';
                                                var hashIdxJson = generatedUri.indexOf('#');
                                                if (hashIdxJson !== -1) { try { nameJson = decodeURIComponent(generatedUri.substring(hashIdxJson + 1)); } catch (e) {} }
                                                var existsJ = false;
                                                for (var jj = 0; jj < validLinks.length; jj++) { if (validLinks[jj].link === generatedUri) { existsJ = true; break; } }
                                                if (!existsJ) validLinks.push({ name: nameJson, link: generatedUri });
                                                if (validLinks.length >= 1000) break;
                                            }
                                        }
                                        if (validLinks.length > 0) isJsonProcessed = true;
                                    }
                                } catch (jsonErr) {}
                            }

                            if (!isJsonProcessed && validLinks.length === 0) {
                                var decoded = text;

                                if (text.indexOf('://') === -1 && text.indexOf('{') === -1 && text.indexOf('[Interface]') === -1) {
                                    var cleanBase64 = text.replace(/[\r\n\s]/g, '').replace(/-/g, '+').replace(/_/g, '/');
                                    while (cleanBase64.length % 4 !== 0) cleanBase64 += '=';
                                    var tempDecoded = parsers.decodeBase64(cleanBase64);
                                    if (tempDecoded) decoded = tempDecoded;
                                }

                                var regex = /(vless|trojan|ss|socks5):\/\/[^\r\n"'<>]+/gi;
                                var matches = decoded.match(regex);
                                if (!matches) matches = text.match(regex);

                                if (matches) {
                                    for (var mi = 0; mi < matches.length; mi++) {
                                        var line = matches[mi].trim();
                                        var name = 'Сервер ' + (validLinks.length + 1);
                                        var hashIdx = line.indexOf('#');
                                        if (hashIdx !== -1) { try { name = decodeURIComponent(line.substring(hashIdx + 1)); } catch (e) {} }
                                        var exists = false;
                                        for (var mj = 0; mj < validLinks.length; mj++) { if (validLinks[mj].link === line) { exists = true; break; } }
                                        if (!exists) validLinks.push({ name: name, link: line });
                                        if (validLinks.length >= 1000) break;
                                    }
                                } else if (text.indexOf('[Interface]') !== -1 && text.indexOf('[Peer]') !== -1) {
                                    var existsAWG = false;
                                    for (var w = 0; w < validLinks.length; w++) { if (validLinks[w].link === text) { existsAWG = true; break; } }
                                    if (!existsAWG) validLinks.push({ name: 'AmneziaWG Сервер', link: text });
                                }
                            }

                            if (validLinks.length > 0) {
                                var updatedCount = 0;

                                for (var ui = 0; ui < linkHistory.length; ui++) {
                                    var oldUrl = linkHistory[ui].link;
                                    var oldName = '';
                                    var lastHash = oldUrl.lastIndexOf('#');

                                    if (lastHash !== -1) {
                                        try { oldName = decodeURIComponent(oldUrl.substring(lastHash + 1)); }
                                        catch (e) { oldName = oldUrl.substring(lastHash + 1); }
                                    }

                                    if (!oldName) continue;

                                    for (var vi = 0; vi < validLinks.length; vi++) {
                                        if (validLinks[vi].name === oldName) {
                                            if (oldUrl !== validLinks[vi].link) {
                                                linkHistory[ui].link = validLinks[vi].link;
                                                updatedCount++;

                                                if (currentLink === oldUrl) {
                                                    currentLink = validLinks[vi].link;
                                                    try { fs.writeFileSync(LINK_FILE, currentLink); } catch (e) {}
                                                }
                                            }
                                            break;
                                        }
                                    }
                                }

                                if (updatedCount > 0) {
                                    try { fs.writeFileSync(HISTORY_FILE, JSON.stringify(linkHistory)); } catch (e) {}
                                }

                                sendJson(res, 200, { success: true, links: validLinks });
                            } else {
                                var snippet2 = (typeof text === 'string') ? text.substring(0, 80) : '';
                                sendParseError(res, 'Серверы не найдены. Сниппет: ' + snippet2);
                            }
                        } catch (e) {
                            sendParseError(res, 'Ошибка обработки: ' + e.message);
                        }
                    }

                    if (data.url) {
                        var subUrl = data.url;
                        if (!subUrl || (subUrl.indexOf('http://') !== 0 && subUrl.indexOf('https://') !== 0)) {
                            sendParseError(res, 'Неверный формат ссылки URL'); return;
                        }

                        if (subUrl.indexOf('hwid=') === -1) {
                            subUrl += (subUrl.indexOf('?') !== -1 ? '&' : '?') + 'hwid=' + encodeURIComponent(deviceHwid);
                        }

                        function fetchCurl(targetUrl, cb) {
                            execFile(
                                MODERN_CURL,
                                ['-s', '-L', '-k', '--connect-timeout', '5', '--max-time', '15', '-A', 'Happ/3.26.2', '-H', 'X-HWID: ' + deviceHwid, targetUrl],
                                { timeout: 20000, maxBuffer: 5242880 },
                                function(error, stdout, stderr) {
                                    if (error) return cb((stderr || error.message).trim());
                                    if (!stdout) return cb('Пустой ответ');
                                    cb(null, stdout);
                                }
                            );
                        }

                        function fetchNative(currentUrl, redirectCount, cb, cookies) {
                            if (redirectCount > 8) return cb('Цикл перенаправлений.');

                            var finished = false;
                            function safeCb(err, result) {
                                if (finished) return;
                                finished = true;
                                cb(err, result);
                            }

                            var parsedUrl = urlModule.parse(currentUrl);
                            var client = parsedUrl.protocol === 'https:' ? https : http;

                            var reqHeaders = {
                                'User-Agent': 'Happ/3.26.2',
                                'Accept': 'application/json, text/plain, */*',
                                'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
                                'Accept-Encoding': 'gzip, deflate',
                                'X-HWID': deviceHwid,
                                'Host': parsedUrl.hostname
                            };

                            if (cookies) reqHeaders['Cookie'] = cookies;

                            var options = {
                                hostname: parsedUrl.hostname,
                                port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
                                path: parsedUrl.path,
                                method: 'GET',
                                headers: reqHeaders,
                                rejectUnauthorized: false,
                                servername: parsedUrl.hostname
                            };

                            var subReq = client.request(options, function(subRes) {
                                var newCookies = cookies || '';
                                if (subRes.headers['set-cookie']) {
                                    var cList = subRes.headers['set-cookie'];
                                    newCookies = Array.isArray(cList) ? cList.map(function(c) { return c.split(';')[0]; }).join('; ') : cList.split(';')[0];
                                }

                                if (subRes.statusCode >= 300 && subRes.statusCode < 400 && subRes.headers.location) {
                                    var redirectUrl = subRes.headers.location;

                                    if (redirectUrl.indexOf('happ://') === 0) {
                                        try {
                                            var parsedHapp = urlModule.parse(redirectUrl, true);
                                            if (parsedHapp.query && parsedHapp.query.url) {
                                                redirectUrl = parsedHapp.query.url;
                                            } else {
                                                var matchUrl = redirectUrl.match(/https?:\/\/[^\s]+/i);
                                                if (matchUrl) redirectUrl = matchUrl[0];
                                            }
                                        } catch (e) {}
                                    }

                                    if (redirectUrl.indexOf('http://') !== 0 && redirectUrl.indexOf('https://') !== 0) {
                                        redirectUrl = urlModule.resolve(currentUrl, redirectUrl);
                                    }
                                    subRes.resume();
                                    return fetchNative(redirectUrl, redirectCount + 1, safeCb, newCookies);
                                }

                                var stream = subRes;
                                if (subRes.headers['content-encoding'] === 'gzip') {
                                    stream = subRes.pipe(zlib.createGunzip());
                                } else if (subRes.headers['content-encoding'] === 'deflate') {
                                    stream = subRes.pipe(zlib.createInflate());
                                }

                                if (stream !== subRes) {
                                    subRes.on('error', function(resErr) {
                                        safeCb('Ошибка потока HTTP: ' + resErr.message);
                                    });
                                }

                                var subData = '';
                                var tooLarge = false;
                                stream.on('data', function(chunk) {
                                    if (tooLarge) return;
                                    subData += chunk;
                                    if (subData.length > 1000000) {
                                        tooLarge = true;
                                        subReq.abort();
                                        safeCb('Ответ сервера слишком большой (>1MB)');
                                    }
                                });

                                stream.on('error', function(streamErr) {
                                    subReq.abort();
                                    safeCb('Ошибка чтения ответа: ' + streamErr.message);
                                });

                                stream.on('end', function() {
                                    if (tooLarge) return;
                                    if (subRes.statusCode !== 200) return safeCb('Ошибка HTTP ' + subRes.statusCode);
                                    safeCb(null, subData);
                                });
                            });

                            subReq.on('error', function(err) { safeCb('Сбой сети HTTP: ' + err.message); });
                            subReq.setTimeout(10000, function() { subReq.abort(); safeCb('Таймаут соединения'); });
                            subReq.end();
                        }

                        fetchCurl(subUrl, function(errCurl, textCurl) {
                            var isHtml = false;
                            if (textCurl) {
                                var cText = textCurl.trim().toLowerCase();
                                if (cText.indexOf('<') === 0 || cText.indexOf('<!doctype') === 0) isHtml = true;
                            }

                            if (errCurl || isHtml || !textCurl) {
                                fetchNative(subUrl, 0, function(errNat, textNat) {
                                    if (errNat) {
                                        sendParseError(res, 'Обе попытки провалились!\nCURL: ' + (errCurl || 'Блок HTML') + '\nNATIVE: ' + errNat);
                                        return;
                                    }
                                    processText(textNat);
                                });
                                return;
                            }

                            processText(textCurl);
                        });
                    } else if (data.text) {
                        processText(data.text);
                    } else {
                        sendParseError(res, 'Нет данных для парсинга');
                    }
                } catch (e) { sendParseError(res, 'Системная ошибка JSON: ' + e.message); }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/send-link') {
            var bodySend = ''; req.on('data', function(c) { bodySend += c; });
            req.on('end', function() {
                try {
                    var data = JSON.parse(bodySend);
                    if (!data.link) throw new Error('No link');

                    var inputStr = data.link.trim();

                    if (inputStr.indexOf('{') === 0) {
                        try {
                            var parsedJson = JSON.parse(inputStr);
                            var converted = parsers.convertJsonToUri(parsedJson);
                            if (converted) { data.link = converted; }
                            else { return sendJson(res, 400, { success: false, error: 'invalid_json_config' }); }
                        } catch (err) { return sendJson(res, 400, { success: false, error: 'invalid_json_format' }); }
                    } else {
                        data.link = inputStr;
                    }

                    var existingIdx = findLinkIndex(data.link);
                    if (existingIdx === -1) {
                        if (linkHistory.length >= MAX_HISTORY) {
                            var removed = false;
                            for (var ri = linkHistory.length - 1; ri >= 0; ri--) { if (!linkHistory[ri].fav) { linkHistory.splice(ri, 1); removed = true; break; } }
                            if (!removed) { return sendJson(res, 400, { success: false, error: 'limit_fav' }); }
                        }
                        var insertIdx = 0; while (insertIdx < linkHistory.length && linkHistory[insertIdx].fav) insertIdx++;
                        linkHistory.splice(insertIdx, 0, { link: data.link, fav: false });
                    } else {
                        var item = linkHistory.splice(existingIdx, 1)[0];
                        if (item.fav) linkHistory.unshift(item);
                        else { var insertIdx2 = 0; while (insertIdx2 < linkHistory.length && linkHistory[insertIdx2].fav) insertIdx2++; linkHistory.splice(insertIdx2, 0, item); }
                    }

                    hasLink = true; currentLink = data.link;
                    fs.writeFileSync(LINK_FILE, currentLink); fs.writeFileSync(HISTORY_FILE, JSON.stringify(linkHistory));
                    sendJson(res, 200, { success: true });
                } catch (e) { sendJson(res, 400, { success: false }); }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/set-link') {
            var bodySet = ''; req.on('data', function(c) { bodySet += c; });
            req.on('end', function() {
                try {
                    var data = JSON.parse(bodySet);
                    if (data.link && findLinkIndex(data.link) !== -1) { currentLink = data.link; hasLink = true; fs.writeFileSync(LINK_FILE, currentLink); }
                    sendJson(res, 200, { success: true });
                } catch (e) { sendJson(res, 400, { success: false }); }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/delete-link') {
            var bodyDel = ''; req.on('data', function(c) { bodyDel += c; });
            req.on('end', function() {
                try {
                    var data = JSON.parse(bodyDel);
                    var idx = findLinkIndex(data.link);
                    if (idx !== -1) {
                        linkHistory.splice(idx, 1);
                        fs.writeFileSync(HISTORY_FILE, JSON.stringify(linkHistory));
                        if (currentLink === data.link) {
                            currentLink = linkHistory.length > 0 ? linkHistory[0].link : '';
                            if (!currentLink) hasLink = false;
                            if (currentLink) fs.writeFileSync(LINK_FILE, currentLink);
                            else try { fs.unlinkSync(LINK_FILE); } catch (e) {}
                        }
                    }
                    sendJson(res, 200, { success: true });
                } catch (e) { sendJson(res, 400, { success: false }); }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/clear-history') {
            var keepFavs = [];
            for (var ci = 0; ci < linkHistory.length; ci++) { if (linkHistory[ci].fav) keepFavs.push(linkHistory[ci]); }
            linkHistory = keepFavs;

            var foundCurrent = false;
            for (var cj = 0; cj < linkHistory.length; cj++) { if (linkHistory[cj].link === currentLink) { foundCurrent = true; break; } }

            if (!foundCurrent) {
                currentLink = linkHistory.length > 0 ? linkHistory[0].link : '';
                if (!currentLink) {
                    hasLink = false;
                    try { fs.unlinkSync(LINK_FILE); } catch (e) {}
                    try { fs.unlinkSync(CONFIG_PATH); } catch (e) {}
                } else { fs.writeFileSync(LINK_FILE, currentLink); }
            }

            fs.writeFileSync(HISTORY_FILE, JSON.stringify(linkHistory));
            sendJson(res, 200, { success: true });
            return;
        }

        if (req.method === 'POST' && req.url === '/toggle-fav') {
            var bodyFav = ''; req.on('data', function(c) { bodyFav += c; });
            req.on('end', function() {
                try {
                    var data = JSON.parse(bodyFav);
                    var idx = findLinkIndex(data.link);
                    if (idx !== -1) {
                        var isNowFav = !linkHistory[idx].fav;
                        var item = linkHistory.splice(idx, 1)[0];
                        item.fav = isNowFav;

                        if (isNowFav) linkHistory.unshift(item);
                        else {
                            var insertIdx = 0;
                            while (insertIdx < linkHistory.length && linkHistory[insertIdx].fav) insertIdx++;
                            linkHistory.splice(insertIdx, 0, item);
                        }
                        fs.writeFileSync(HISTORY_FILE, JSON.stringify(linkHistory));
                        sendJson(res, 200, { success: true, fav: item.fav });
                    } else { sendJson(res, 400, { success: false, error: 'not_found' }); }
                } catch (e) { sendJson(res, 400, { success: false }); }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/get-start-cmds') {
            var body2 = ''; req.on('data', function(c) { body2 += c; });
            req.on('end', function() {
                try {
                    var data = JSON.parse(body2 || '{}');
                    vpnScripts.prepareStartScript(data.link || currentLink, function(err, command) {
                        if (err) return sendJson(res, 400, { success: false, error: err.message });
                        sendJson(res, 200, { success: true, command: command });
                    });
                } catch (e) { sendJson(res, 400, { success: false, error: e.message }); }
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/start-vpn') {
            if (isBusy) return sendJson(res, 400, { success: false, error: 'Операция уже выполняется' });
            isBusy = true;
            vpnScripts.prepareStartScript(currentLink, function(err, cmd) {
                if (err) { isBusy = false; return sendJson(res, 400, { success: false, error: err.message }); }
                execRoot(cmd, function(execErr) {
                    isBusy = false;
                    if (!execErr && !fs.existsSync(RUN_FLAG)) {
                        execErr = new Error('Ядро не запустилось. Откройте диагностику.');
                    }
                    if (execErr) return sendJson(res, 400, { success: false, error: execErr.message });
                    sendJson(res, 200, { success: true });
                });
            });
            return;
        }

        // === БЫСТРАЯ ОСТАНОВКА ЧЕРЕЗ WATCHDOG (1-2 сек) + РЕЗЕРВ ЧЕРЕЗ ROOT ===
        if (req.method === 'POST' && (req.url === '/stop-vpn' || req.url === '/kill-vpn')) {
            if (isBusy) return sendJson(res, 400, { success: false, error: 'Операция уже выполняется' });
            isBusy = true;

            function runFallbackStop() {
                var stopCmd = vpnScripts.buildStopCommand(true);
                try {
                    fs.writeFileSync(STOP_SCRIPT, '#!/bin/sh\n' + stopCmd + '\n');
                    try { fs.chmodSync(STOP_SCRIPT, 493); } catch (ce) {}
                    stopCmd = 'sh ' + STOP_SCRIPT;
                } catch (e) {}
                execRoot(stopCmd, function(execErr) {
                    isBusy = false;
                    if (execErr) return sendJson(res, 400, { success: false, error: execErr.message });
                    sendJson(res, 200, { success: true });
                }, 15000);
            }

            // Пытаемся остановить через уже запущенный от root watchdog (без вызова luna-send-pub)
            var dieWritten = false;
            if (fs.existsSync(RUN_FLAG)) {
                try {
                    fs.writeFileSync(DIE_FLAG, '1');
                    dieWritten = true;
                } catch (e) {}
            }

            if (!dieWritten) {
                return runFallbackStop();
            }

            var waitTicks = 0;
            var waitTimer = setInterval(function() {
                waitTicks++;
                if (!fs.existsSync(RUN_FLAG)) {
                    clearInterval(waitTimer);
                    isBusy = false;
                    return sendJson(res, 200, { success: true });
                }
                if (waitTicks >= 16) { // 4 секунды
                    clearInterval(waitTimer);
                    runFallbackStop();
                }
            }, 250);
            return;
        }

        if (req.method === 'POST' && req.url === '/clear-action') {
            pendingAction = '';
            sendJson(res, 200, { success: true });
            return;
        }

        if (req.method === 'POST' && req.url === '/ping-server') {
            var bodyPing = ''; req.on('data', function(c) { bodyPing += c; });
            req.on('end', function() {
                try {
                    var data = JSON.parse(bodyPing);
                    var link = data.link;
                    if (!link) return sendJson(res, 400, { success: false, error: 'No link' });
                    var outbound = parsers.UniversalParser(link);
                    if (!outbound || !outbound.server) return sendJson(res, 400, { success: false, error: 'Parse error' });

                    var host = outbound.server; var port = outbound.server_port || 443;
                    var startTime = Date.now(); var socket = new net.Socket(); var finished = false;

                    socket.setTimeout(2500);
                    socket.on('connect', function() {
                        if (finished) return; finished = true;
                        var duration = Date.now() - startTime;
                        socket.destroy();
                        sendJson(res, 200, { success: true, ping: duration });
                    });
                    socket.on('timeout', function() {
                        if (finished) return; finished = true;
                        socket.destroy();
                        sendJson(res, 200, { success: false, error: 'Timeout' });
                    });
                    socket.on('error', function() {
                        if (finished) return; finished = true;
                        socket.destroy();
                        sendJson(res, 200, { success: false, error: 'Error' });
                    });
                    socket.connect(port, host);
                } catch (e) { sendJson(res, 400, { success: false, error: 'Catch error' }); }
            });
            return;
        }

        if (req.method === 'GET' && req.url === '/run-diagnostics') {
            var diagCmds = [
                'echo \'--- STARTUP LOG ---\'',
                'tail -n 25 ' + START_LOG + ' 2>/dev/null || echo \'No log\'',
                'echo \'\'',
                'echo \'--- XRAY LOG ---\'',
                'tail -n 35 ' + RUNTIME_PATH + '/xray.log 2>/dev/null | grep -v \'│\' | grep -v \'─\' | grep -v \'┌\' | grep -v \'└\' || echo \'No log\''
            ].join(' ; ');

            exec(diagCmds, function(error, stdout, stderr) {
                var output = (stdout || '').trim();
                if (stderr) output += '\nERRORS:\n' + stderr.trim();
                if (!output) output = 'Нет данных для отображения';

                var pingDone = false;
                function finishDiag(pingStatus) {
                    if (pingDone) return;
                    pingDone = true;
                    output += '\n\n--- GOOGLE PING ---\n' + pingStatus;
                    sendJson(res, 200, { success: true, log: output });
                }

                var pingStart = Date.now();
                var checkReq = https.request({
                    hostname: 'www.google.com',
                    port: 443,
                    path: '/generate_204',
                    method: 'GET',
                    rejectUnauthorized: false
                }, function(checkRes) {
                    checkRes.resume();
                    var ms = Date.now() - pingStart;
                    finishDiag('Connect OK (HTTP ' + checkRes.statusCode + ', ' + ms + ' ms)');
                });
                checkReq.setTimeout(8000, function() {
                    checkReq.abort();
                    finishDiag('Connection timeout (8s)');
                });
                checkReq.on('error', function(reqErr) {
                    finishDiag('Connection error: ' + reqErr.message);
                });
                checkReq.end();
            });
            return;
        }

        res.writeHead(404); res.end('Not found');
    });

    server.listen(8888, '0.0.0.0', function() {});
}

// СТАРТ СЛУЖБЫ
ensureStorageAndStart(initAndListen);