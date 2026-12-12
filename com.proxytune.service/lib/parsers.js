'use strict';

var urlModule = require('url');

function encodeBase64(str) {
    try {
        if (typeof Buffer.from === 'function') {
            return Buffer.from(String(str), 'utf8').toString('base64');
        } else {
            return new Buffer(String(str), 'utf8').toString('base64');
        }
    } catch (e) { return ''; }
}

function decodeBase64(str) {
    try {
        var clean = String(str || '').replace(/[\r\n\s]/g, '').replace(/-/g, '+').replace(/_/g, '/');
        while (clean.length % 4 !== 0) clean += '=';
        if (typeof Buffer.from === 'function') {
            return Buffer.from(clean, 'base64').toString('utf8');
        } else {
            return new Buffer(clean, 'base64').toString('utf8');
        }
    } catch (e) { return ''; }
}

function cloneJson(obj) {
    return JSON.parse(JSON.stringify(obj));
}

function isTruthyFlag(val) {
    if (val === true || val === 1) return true;
    if (typeof val === 'string') {
        var lower = val.trim().toLowerCase();
        return lower === '1' || lower === 'true' || lower === 'yes';
    }
    return false;
}

function unwrapDeeplink(raw) {
    if (!raw || typeof raw !== 'string') return '';
    var s = raw.trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (/^happ:\/\/crypt/i.test(s)) return s;

    if (!/^(happ|v2raytun|hiddify|streisand|v2rayng|clash|shadowrocket|sub):\/\//i.test(s)) {
        return s;
    }

    try {
        var parsed = urlModule.parse(s, true);
        if (parsed && parsed.query && parsed.query.url) {
            var qUrl = String(parsed.query.url).trim();
            if (/^https?:\/\//i.test(qUrl)) return qUrl;
        }
    } catch (e) {}

    var encMatch = s.match(/https?%3A%2F%2F[^\s"'<>]+/i);
    if (encMatch) {
        try {
            var decUrl = decodeURIComponent(encMatch[0]);
            if (/^https?:\/\//i.test(decUrl)) return decUrl;
        } catch (e2) {}
    }

    var directMatch = s.match(/https?:\/\/[^\s"'<>]+/i);
    if (directMatch) return directMatch[0];

    return s;
}

function parseVmessJson(uri) {
    if (!uri || uri.indexOf('vmess://') !== 0) return null;
    try {
        var body = uri.substring(8).trim();
        var hashIdx = body.indexOf('#');
        if (hashIdx !== -1) body = body.substring(0, hashIdx);
        var decoded = decodeBase64(body);
        if (!decoded) return null;
        var obj = JSON.parse(decoded);
        return (obj && typeof obj === 'object') ? obj : null;
    } catch (e) {
        return null;
    }
}

function extractVmessName(uri) {
    var obj = parseVmessJson(uri);
    if (obj) {
        if (obj.ps && String(obj.ps).trim()) return String(obj.ps).trim();
        if (obj.add) return 'vmess://' + obj.add + (obj.port ? (':' + obj.port) : '');
    }
    var hashIdx = String(uri || '').lastIndexOf('#');
    if (hashIdx !== -1) {
        try { return decodeURIComponent(uri.substring(hashIdx + 1)); }
        catch (e) { return uri.substring(hashIdx + 1); }
    }
    return 'VMess Сервер';
}

function parseSocksUri(text) {
    if (!text) return null;
    var schemeMatch = text.match(/^(socks5h?|socks):\/\//i);
    if (!schemeMatch) return null;

    var body = text.substring(schemeMatch[0].length).trim();
    var hashIdx = body.indexOf('#');
    if (hashIdx !== -1) body = body.substring(0, hashIdx);
    var qIdx = body.indexOf('?');
    if (qIdx !== -1) body = body.substring(0, qIdx);
    body = body.trim();
    if (!body) return null;

    // Поддержка полного Base64 вида socks://<base64(user:pass@host:port)>
    if (body.indexOf(':') === -1 && body.indexOf('@') === -1 && body.indexOf('.') === -1) {
        var decodedFull = decodeBase64(body).trim();
        if (decodedFull && /^([^:@\s]+:[^@\s]*@)?[a-zA-Z0-9._-]+:\d+$/.test(decodedFull)) {
            body = decodedFull;
        }
    }

    var authPart = '';
    var hostPortPart = body;
    var atIdx = body.lastIndexOf('@');
    if (atIdx !== -1) {
        authPart = body.substring(0, atIdx);
        hostPortPart = body.substring(atIdx + 1);
    }

    var slashIdx = hostPortPart.indexOf('/');
    if (slashIdx !== -1) hostPortPart = hostPortPart.substring(0, slashIdx);

    var host = hostPortPart;
    var port = 1080;
    var colonIdx = hostPortPart.lastIndexOf(':');
    if (colonIdx !== -1) {
        host = hostPortPart.substring(0, colonIdx);
        var parsedPort = parseInt(hostPortPart.substring(colonIdx + 1), 10);
        if (!isNaN(parsedPort) && parsedPort > 0 && parsedPort <= 65535) {
            port = parsedPort;
        }
    }
    host = host.trim();
    if (!host) return null;

    var username = '';
    var password = '';
    if (authPart) {
        if (authPart.indexOf(':') !== -1) {
            var cIdx = authPart.indexOf(':');
            try { username = decodeURIComponent(authPart.substring(0, cIdx)); } catch (e1) { username = authPart.substring(0, cIdx); }
            try { password = decodeURIComponent(authPart.substring(cIdx + 1)); } catch (e2) { password = authPart.substring(cIdx + 1); }
        } else {
            var b64Auth = decodeBase64(authPart);
            if (b64Auth && b64Auth.indexOf(':') !== -1 && !/[\x00-\x08\x0E-\x1F]/.test(b64Auth)) {
                var bIdx = b64Auth.indexOf(':');
                username = b64Auth.substring(0, bIdx);
                password = b64Auth.substring(bIdx + 1);
            } else {
                try { username = decodeURIComponent(authPart); } catch (e3) { username = authPart; }
            }
        }
    }

    return {
        type: 'socks',
        server: host,
        server_port: port,
        username: username,
        password: password
    };
}

function extractSocksName(uri) {
    var str = String(uri || '').trim();
    var hashIdx = str.lastIndexOf('#');
    if (hashIdx !== -1) {
        try {
            var remark = decodeURIComponent(str.substring(hashIdx + 1)).trim();
            if (remark) return remark;
        } catch (e) {
            var rawRemark = str.substring(hashIdx + 1).trim();
            if (rawRemark) return rawRemark;
        }
    }
    var ob = parseSocksUri(str);
    if (ob && ob.server) {
        return 'SOCKS5 ' + ob.server + ':' + ob.server_port;
    }
    return 'SOCKS5 Сервер';
}

function extractJsonName(jsonStr) {
    try {
        var obj = (typeof jsonStr === 'string') ? JSON.parse(jsonStr) : jsonStr;
        if (obj && typeof obj === 'object') {
            var r = obj.remarks || obj.remark || (obj.meta && obj.meta.serverDescription);
            if (r && String(r).trim()) return String(r).trim();
        }
    } catch (e) {}
    return '[JSON] Конфиг';
}

function isGenericTag(tag) {
    if (!tag) return true;
    return /^(proxy|out|outbound|direct|default|main|server|node|vless|vmess|trojan|ss|shadowsocks)([-_\s]?\d+)?$/i.test(String(tag).trim());
}

function isNonProxyProtocol(proto) {
    var p = String(proto || '').toLowerCase();
    return !p || p === 'freedom' || p === 'blackhole' || p === 'dns' || p === 'loopback';
}

function getOutboundDialerProxies(ob) {
    var refs = [];
    if (!ob || !ob.streamSettings) return refs;
    var st = ob.streamSettings;
    if (st.sockopt && st.sockopt.dialerProxy) {
        refs.push(String(st.sockopt.dialerProxy));
    }
    var xh = st.xhttpSettings || st.splithttpSettings;
    if (xh && xh.extra && xh.extra.downloadSettings && xh.extra.downloadSettings.sockopt && xh.extra.downloadSettings.sockopt.dialerProxy) {
        refs.push(String(xh.extra.downloadSettings.sockopt.dialerProxy));
    }
    return refs;
}

function rewriteDialerProxyTag(ob, oldTag, newTag) {
    if (!ob || !ob.streamSettings) return;
    var st = ob.streamSettings;
    if (st.sockopt && st.sockopt.dialerProxy === oldTag) {
        st.sockopt.dialerProxy = newTag;
    }
    var xh = st.xhttpSettings || st.splithttpSettings;
    if (xh && xh.extra && xh.extra.downloadSettings && xh.extra.downloadSettings.sockopt && xh.extra.downloadSettings.sockopt.dialerProxy === oldTag) {
        xh.extra.downloadSettings.sockopt.dialerProxy = newTag;
    }
}

function getOutboundEndpoint(ob) {
    if (!ob || !ob.settings) return null;
    var s = ob.settings;
    if (Array.isArray(s.vnext) && s.vnext[0] && s.vnext[0].address) {
        return { address: String(s.vnext[0].address).trim(), port: parseInt(s.vnext[0].port, 10) || 443 };
    }
    if (Array.isArray(s.servers) && s.servers[0] && s.servers[0].address) {
        return { address: String(s.servers[0].address).trim(), port: parseInt(s.servers[0].port, 10) || 443 };
    }
    if (s.address) {
        return { address: String(s.address).trim(), port: parseInt(s.port, 10) || 443 };
    }
    if (Array.isArray(s.peers) && s.peers[0] && s.peers[0].endpoint) {
        var epStr = String(s.peers[0].endpoint).trim();
        var m = epStr.match(/^([a-zA-Z0-9\.\-]+):(\d+)$/);
        if (m) return { address: m[1], port: parseInt(m[2], 10) };
    }
    return null;
}

function collectOutboundChain(entryOut, byTag) {
    var mainCopy = cloneJson(entryOut);
    mainCopy.tag = 'proxy';

    var collected = [mainCopy];
    var visited = {};
    if (entryOut.tag) visited[String(entryOut.tag)] = true;

    var renameMap = {};
    var usedTags = { proxy: true, direct: true, block: true };
    var hopCounter = 1;

    var queue = [mainCopy];
    while (queue.length > 0) {
        var cur = queue.shift();
        var refs = getOutboundDialerProxies(cur);
        for (var i = 0; i < refs.length; i++) {
            var refTag = refs[i];
            if (!refTag || !byTag[refTag]) continue;

            if (renameMap[refTag]) {
                rewriteDialerProxyTag(cur, refTag, renameMap[refTag]);
                continue;
            }
            if (visited[refTag]) continue;
            visited[refTag] = true;

            var helperCopy = cloneJson(byTag[refTag]);
            var finalTag = refTag;
            if (usedTags[finalTag]) {
                while (usedTags['pt_hop_' + hopCounter]) hopCounter++;
                finalTag = 'pt_hop_' + hopCounter;
                hopCounter++;
                renameMap[refTag] = finalTag;
                helperCopy.tag = finalTag;
                rewriteDialerProxyTag(cur, refTag, finalTag);
            }
            usedTags[finalTag] = true;
            collected.push(helperCopy);
            queue.push(helperCopy);
        }
    }

    return collected;
}

function findPhysicalEndpoint(outbounds) {
    if (!Array.isArray(outbounds) || outbounds.length === 0) return null;

    var byTag = {};
    for (var i = 0; i < outbounds.length; i++) {
        if (outbounds[i] && outbounds[i].tag) {
            byTag[String(outbounds[i].tag)] = i;
        }
    }

    var visited = {};
    var curIdx = 0;
    var lastPhysical = null;

    while (curIdx >= 0 && curIdx < outbounds.length && !visited[curIdx]) {
        visited[curIdx] = true;
        var ob = outbounds[curIdx];
        var ep = getOutboundEndpoint(ob);
        if (ep && ep.address) {
            lastPhysical = {
                address: ep.address,
                port: ep.port,
                outboundIndex: curIdx
            };
        }
        var nextTag = ob && ob.streamSettings && ob.streamSettings.sockopt && ob.streamSettings.sockopt.dialerProxy;
        if (nextTag && typeof byTag[String(nextTag)] === 'number') {
            curIdx = byTag[String(nextTag)];
        } else {
            break;
        }
    }

    return lastPhysical;
}

function findUnsupportedTransportInOutbounds(outbounds) {
    if (!Array.isArray(outbounds)) return null;
    for (var i = 0; i < outbounds.length; i++) {
        var netType = outbounds[i] && outbounds[i].streamSettings && outbounds[i].streamSettings.network;
        if (!netType) continue;
        var t = String(netType).toLowerCase();
        if (t === 'http' || t === 'h2' || t === 'h3' || t === 'quic') {
            return t;
        }
    }
    return null;
}

function expandJsonProfiles(value) {
    var source = Array.isArray(value) ? value : [value];
    var expanded = [];

    for (var si = 0; si < source.length; si++) {
        var item = source[si];
        if (!item || typeof item !== 'object') continue;

        if (item._pt === 1 && Array.isArray(item.outbounds) && item.outbounds.length > 0) {
            var epReady = findPhysicalEndpoint(item.outbounds);
            if (epReady) {
                expanded.push({
                    _pt: 1,
                    remarks: String(item.remarks || 'JSON Сервер').trim(),
                    outbounds: cloneJson(item.outbounds)
                });
            }
            continue;
        }

        var outs = Array.isArray(item.outbounds) ? item.outbounds : [];
        if (outs.length === 0) continue;

        var byTag = {};
        var referencedTags = {};
        for (var ti = 0; ti < outs.length; ti++) {
            if (!outs[ti] || typeof outs[ti] !== 'object') continue;
            if (outs[ti].tag) byTag[String(outs[ti].tag)] = outs[ti];
            var refs = getOutboundDialerProxies(outs[ti]);
            for (var ri = 0; ri < refs.length; ri++) {
                referencedTags[refs[ri]] = true;
            }
        }

        var allProxyOuts = [];
        var topProxyOuts = [];
        for (var oi = 0; oi < outs.length; oi++) {
            var ob = outs[oi];
            if (!ob || isNonProxyProtocol(ob.protocol)) continue;
            allProxyOuts.push(ob);
            if (!ob.tag || !referencedTags[String(ob.tag)]) {
                topProxyOuts.push(ob);
            }
        }

        var entryOuts = topProxyOuts.length > 0 ? topProxyOuts : allProxyOuts;
        if (entryOuts.length === 0) continue;

        var baseName = (item.remarks || item.remark || (item.meta && item.meta.serverDescription)) || '';
        baseName = String(baseName).trim();

        for (var pi = 0; pi < entryOuts.length; pi++) {
            var entry = entryOuts[pi];
            var chain = collectOutboundChain(entry, byTag);
            if (!findPhysicalEndpoint(chain)) continue;

            var tag = entry.tag ? String(entry.tag).trim() : '';
            var finalName = '';

            if (entryOuts.length === 1) {
                finalName = (baseName && (!isGenericTag(baseName) || isGenericTag(tag))) ? baseName : (tag || baseName || ('JSON ' + String(entry.protocol || 'PROXY').toUpperCase()));
            } else if (baseName) {
                finalName = !isGenericTag(tag)
                    ? (baseName + ' (' + tag + ')')
                    : (pi === 0 ? baseName : (baseName + ' #' + (pi + 1)));
            } else {
                finalName = tag || ('JSON Сервер ' + (pi + 1));
            }

            expanded.push({
                _pt: 1,
                remarks: finalName,
                outbounds: chain
            });
        }
    }

    return expanded;
}

function serializeJsonProfile(profile) {
    try {
        if (!profile || typeof profile !== 'object') return null;
        var normalized = profile;
        if (profile._pt !== 1) {
            var list = expandJsonProfiles(profile);
            if (!list || list.length === 0) return null;
            normalized = list[0];
        }
        if (!Array.isArray(normalized.outbounds) || normalized.outbounds.length === 0) return null;
        if (!findPhysicalEndpoint(normalized.outbounds)) return null;

        return JSON.stringify({
            _pt: 1,
            remarks: String(normalized.remarks || 'JSON Сервер').trim(),
            outbounds: normalized.outbounds
        });
    } catch (e) {
        return null;
    }
}

function convertJsonToUri(jsonObj) {
    try {
        var outbounds = jsonObj.outbounds || [];
        var targetOutbound = null;
        for (var i = 0; i < outbounds.length; i++) {
            var proto = outbounds[i].protocol;
            if (proto === 'vless' || proto === 'vmess' || proto === 'trojan' || proto === 'shadowsocks') {
                targetOutbound = outbounds[i];
                break;
            }
        }
        if (!targetOutbound) return null;

        var protocol = targetOutbound.protocol;
        var stream = targetOutbound.streamSettings || {};
        var network = stream.network === 'raw' ? 'tcp' : (stream.network || 'tcp');
        if (network === 'splithttp') network = 'xhttp';
        var security = stream.security || 'none';
        var remarks = jsonObj.remarks || jsonObj.remark || (jsonObj.meta && jsonObj.meta.serverDescription) || ('JSON ' + protocol.toUpperCase());

        if (protocol === 'vmess') {
            var vnextVm = targetOutbound.settings && targetOutbound.settings.vnext && targetOutbound.settings.vnext[0];
            var userVm = vnextVm && vnextVm.users && vnextVm.users[0];
            if (!vnextVm || !userVm) return null;

            var vmObj = {
                v: '2',
                ps: remarks,
                add: vnextVm.address,
                port: String(vnextVm.port || 443),
                id: userVm.id || '',
                aid: String(userVm.alterId || 0),
                scy: userVm.security || 'auto',
                net: network,
                type: 'none',
                host: '',
                path: '',
                tls: security === 'tls' ? 'tls' : '',
                sni: '',
                alpn: '',
                fp: ''
            };

            if (security === 'tls' && stream.tlsSettings) {
                var tsVm = stream.tlsSettings;
                if (tsVm.serverName) vmObj.sni = tsVm.serverName;
                if (tsVm.fingerprint) vmObj.fp = tsVm.fingerprint;
                if (tsVm.alpn && Array.isArray(tsVm.alpn)) vmObj.alpn = tsVm.alpn.join(',');
                if (tsVm.allowInsecure) vmObj.allowInsecure = 1;
            }

            if (network === 'ws' && stream.wsSettings) {
                if (stream.wsSettings.path) vmObj.path = stream.wsSettings.path;
                var wsHostVm = stream.wsSettings.host || (stream.wsSettings.headers && stream.wsSettings.headers.Host);
                if (wsHostVm) vmObj.host = wsHostVm;
            } else if (network === 'grpc' && stream.grpcSettings) {
                if (stream.grpcSettings.serviceName) vmObj.path = stream.grpcSettings.serviceName;
                if (stream.grpcSettings.multiMode) vmObj.type = 'multi';
            } else {
                var extraVm = stream.xhttpSettings || stream.splithttpSettings || stream.httpupgradeSettings;
                if (extraVm) {
                    if (extraVm.path) vmObj.path = extraVm.path;
                    if (extraVm.host) vmObj.host = extraVm.host;
                    if (extraVm.mode) vmObj.mode = extraVm.mode;
                    if (extraVm.extra && typeof extraVm.extra === 'object') vmObj.extra = extraVm.extra;
                }
            }

            var vmEncoded = encodeBase64(JSON.stringify(vmObj));
            return vmEncoded ? ('vmess://' + vmEncoded) : null;
        }

        var address = '', port = 443, passwordOrId = '', flow = '', encryption = '', method = '';

        if (protocol === 'vless') {
            var vnext = targetOutbound.settings && targetOutbound.settings.vnext && targetOutbound.settings.vnext[0];
            if (!vnext) return null;
            address = vnext.address; port = vnext.port;
            passwordOrId = vnext.users && vnext.users[0] && vnext.users[0].id;
            flow = (vnext.users && vnext.users[0] && vnext.users[0].flow) || '';
            encryption = (vnext.users && vnext.users[0] && vnext.users[0].encryption) || '';
        } else if (protocol === 'trojan' || protocol === 'shadowsocks') {
            var servers = targetOutbound.settings && targetOutbound.settings.servers && targetOutbound.settings.servers[0];
            if (!servers) return null;
            address = servers.address; port = servers.port;
            passwordOrId = servers.password;
            if (protocol === 'shadowsocks') { method = servers.method || 'aes-256-gcm'; }
        }

        var uri = '';
        if (protocol === 'vless') {
            uri = 'vless://' + passwordOrId + '@' + address + ':' + port + '?type=' + network + '&security=' + security;
            if (flow) uri += '&flow=' + encodeURIComponent(flow);
            if (encryption && encryption !== 'none') uri += '&encryption=' + encodeURIComponent(encryption);
        } else if (protocol === 'trojan') {
            uri = 'trojan://' + passwordOrId + '@' + address + ':' + port + '?type=' + network + '&security=' + security;
        } else if (protocol === 'shadowsocks') {
            var authStr = encodeURIComponent(method) + ':' + encodeURIComponent(passwordOrId);
            uri = 'ss://' + authStr + '@' + address + ':' + port;
        }

        if (protocol === 'vless' || protocol === 'trojan') {
            if (security === 'reality' && stream.realitySettings) {
                var rs = stream.realitySettings;
                if (rs.publicKey) uri += '&pbk=' + encodeURIComponent(rs.publicKey);
                if (rs.serverName) uri += '&sni=' + encodeURIComponent(rs.serverName);
                if (rs.shortId) uri += '&sid=' + encodeURIComponent(rs.shortId);
                if (rs.fingerprint) uri += '&fp=' + encodeURIComponent(rs.fingerprint);
                if (rs.spiderX) uri += '&spx=' + encodeURIComponent(rs.spiderX);
            } else if (security === 'tls' && stream.tlsSettings) {
                var ts = stream.tlsSettings;
                if (ts.serverName) uri += '&sni=' + encodeURIComponent(ts.serverName);
                if (ts.fingerprint) uri += '&fp=' + encodeURIComponent(ts.fingerprint);
                if (ts.alpn && Array.isArray(ts.alpn)) uri += '&alpn=' + encodeURIComponent(ts.alpn.join(','));
                if (ts.allowInsecure) uri += '&allowInsecure=1';
            }

            if (stream.grpcSettings) {
                if (stream.grpcSettings.serviceName) uri += '&serviceName=' + encodeURIComponent(stream.grpcSettings.serviceName);
                if (stream.grpcSettings.multiMode) uri += '&mode=multi';
            }
            if (network === 'ws' && stream.wsSettings) {
                if (stream.wsSettings.path) uri += '&path=' + encodeURIComponent(stream.wsSettings.path);
                var wsHost = stream.wsSettings.host || (stream.wsSettings.headers && stream.wsSettings.headers.Host);
                if (wsHost) uri += '&host=' + encodeURIComponent(wsHost);
            }
            var extraTransport = stream.xhttpSettings || stream.splithttpSettings || stream.httpupgradeSettings;
            if (extraTransport) {
                if (extraTransport.path) uri += '&path=' + encodeURIComponent(extraTransport.path);
                if (extraTransport.host) uri += '&host=' + encodeURIComponent(extraTransport.host);
                if (extraTransport.mode) uri += '&mode=' + encodeURIComponent(extraTransport.mode);
                if (extraTransport.extra && typeof extraTransport.extra === 'object') {
                    try { uri += '&extra=' + encodeURIComponent(JSON.stringify(extraTransport.extra)); } catch (exErr) {}
                }
            }
        }

        uri += '#' + encodeURIComponent(remarks);
        return uri;
    } catch (e) { return null; }
}

function applyStreamTransport(outbound, q, cleanSni) {
    var t = q.type ? String(q.type).toLowerCase() : '';

    if (t === 'ws') {
        var wsHost = q.host || cleanSni;
        outbound.transport = { type: 'ws', path: q.path || '/', host: wsHost, headers: { Host: wsHost } };
    } else if (t === 'grpc') {
        outbound.transport = { type: 'grpc', service_name: q.serviceName || q.path || '', multi_mode: q.mode === 'multi' };
    } else if (t === 'xhttp' || t === 'splithttp') {
        outbound.transport = { type: 'xhttp', path: q.path || '/' };
        var xhttpHost = q.host || cleanSni;
        if (xhttpHost) outbound.transport.host = [xhttpHost];
        if (q.mode) outbound.transport.mode = q.mode;
        if (q.extra) {
            if (typeof q.extra === 'object') {
                outbound.transport.extra = q.extra;
            } else {
                try {
                    var parsedExtra = JSON.parse(q.extra);
                    if (parsedExtra && typeof parsedExtra === 'object') {
                        outbound.transport.extra = parsedExtra;
                    }
                } catch (exErr) {}
            }
        }
    } else if (t === 'httpupgrade') {
        outbound.transport = { type: 'httpupgrade', path: q.path || '/' };
        var huHost = q.host || cleanSni;
        if (huHost) outbound.transport.host = [huHost];
    } else if (t === 'http' || t === 'h2' || t === 'h3' || t === 'quic') {
        outbound.unsupported_transport = t;
    }
}

function UniversalParser(text) {
    if (!text) return null;
    text = text.trim();

    if (text.indexOf('{') === 0) {
        try {
            var parsedObj = JSON.parse(text);
            var profiles = expandJsonProfiles(parsedObj);
            if (!profiles || profiles.length === 0) return null;

            var prof = profiles[0];
            var ep = findPhysicalEndpoint(prof.outbounds);
            if (!ep || !ep.address) return null;

            var resJson = {
                type: 'xray_json',
                remarks: prof.remarks,
                server: ep.address,
                server_port: ep.port || 443,
                target_outbound_index: ep.outboundIndex,
                outbounds: prof.outbounds
            };
            var badTransport = findUnsupportedTransportInOutbounds(prof.outbounds);
            if (badTransport) resJson.unsupported_transport = badTransport;
            return resJson;
        } catch (e) { return null; }
    }

    if (text.indexOf('[Interface]') !== -1 && text.indexOf('[Peer]') !== -1) {
        try {
            var normalizedText = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
            var localIpMatch = normalizedText.match(/Address\s*=\s*([0-9\.\/]+)/i);
            var endpointMatch = normalizedText.match(/Endpoint\s*=\s*([a-zA-Z0-9\.\-]+):(\d+)/i);

            var cleanedConfig = normalizedText.split('\n').filter(function(line) {
                return !/^(Address|DNS|MTU|PostUp|PostDown|PreUp|PreDown)\s*=/i.test(line.trim());
            }).join('\n');

            if (localIpMatch && endpointMatch) {
                return {
                    type: 'amneziawg',
                    local_ip: localIpMatch[1],
                    server: endpointMatch[1],
                    server_port: parseInt(endpointMatch[2], 10),
                    raw_config: cleanedConfig
                };
            }
        } catch (e) { return null; }
    }

    if (text.indexOf('vless://') === 0) {
        try {
            var u = urlModule.parse(text, true);
            var outbound = { type: 'vless', server: u.hostname, server_port: parseInt(u.port, 10) || 443, uuid: u.auth || '' };
            var q = u.query;

            if (q.flow) outbound.flow = q.flow;
            if (q.encryption && q.encryption !== 'none') outbound.encryption = q.encryption;

            var rawSni = q.sni || u.hostname;
            var cleanSni = rawSni ? rawSni.split(',')[0].trim() : u.hostname;

            applyStreamTransport(outbound, q, cleanSni);

            if (q.security === 'reality') {
                outbound.tls = {
                    enabled: true,
                    server_name: cleanSni,
                    utls: { fingerprint: q.fp || 'firefox' },
                    reality: { enabled: true, public_key: q.pbk || '' }
                };
                if (typeof q.sid !== 'undefined') outbound.tls.reality.short_id = q.sid;
                if (typeof q.spx !== 'undefined') outbound.tls.reality.spider_x = q.spx;
            } else if (q.security === 'tls') {
                outbound.tls = { enabled: true, server_name: cleanSni, utls: { fingerprint: q.fp || 'firefox' } };
                if (isTruthyFlag(q.allowInsecure) || isTruthyFlag(q.insecure)) {
                    outbound.tls.insecure = true;
                }
            }
            if (q.alpn && outbound.tls) {
                outbound.tls.alpn = q.alpn.split(',').map(function(s) { return s.trim(); });
            }
            return outbound;
        } catch (e) { return null; }
    }

    if (text.indexOf('vmess://') === 0) {
        try {
            var vm = parseVmessJson(text);
            if (!vm || !vm.add || !vm.id) return null;

            var vmHost = String(vm.add).trim();
            var outboundVm = {
                type: 'vmess',
                server: vmHost,
                server_port: parseInt(vm.port, 10) || 443,
                uuid: String(vm.id).trim(),
                alter_id: parseInt(vm.aid, 10) || 0,
                security: vm.scy || vm.security || 'auto'
            };

            var rawSniVm = vm.sni || vm.host || vmHost;
            var cleanSniVm = rawSniVm ? String(rawSniVm).split(',')[0].trim() : vmHost;

            var vmNet = vm.net ? String(vm.net).toLowerCase() : 'tcp';
            if (vmNet === 'raw') vmNet = 'tcp';

            applyStreamTransport(outboundVm, {
                type: vmNet,
                path: vm.path || '/',
                host: vm.host || '',
                serviceName: vm.path || '',
                mode: vm.mode || (vm.type === 'multi' ? 'multi' : ''),
                extra: vm.extra
            }, cleanSniVm);

            var tlsVal = vm.tls ? String(vm.tls).toLowerCase() : '';
            if (tlsVal === 'tls' || tlsVal === '1' || tlsVal === 'true') {
                outboundVm.tls = { enabled: true, server_name: cleanSniVm };
                if (vm.fp) outboundVm.tls.utls = { fingerprint: String(vm.fp) };
                if (vm.alpn) {
                    outboundVm.tls.alpn = Array.isArray(vm.alpn)
                        ? vm.alpn
                        : String(vm.alpn).split(',').map(function(s) { return s.trim(); });
                }
                if (isTruthyFlag(vm.allowInsecure) || isTruthyFlag(vm.insecure) || isTruthyFlag(vm['skip-cert-verify'])) {
                    outboundVm.tls.insecure = true;
                }
            }
            return outboundVm;
        } catch (e) { return null; }
    }

    if (text.indexOf('trojan://') === 0) {
        try {
            var u4 = urlModule.parse(text, true); var q4 = u4.query;
            var outbound4 = { type: 'trojan', server: u4.hostname, server_port: parseInt(u4.port, 10) || 443, password: u4.auth || '' };

            var rawSni4 = q4.sni || u4.hostname;
            var cleanSni4 = rawSni4 ? rawSni4.split(',')[0].trim() : u4.hostname;

            applyStreamTransport(outbound4, q4, cleanSni4);

            if (q4.security === 'reality') {
                outbound4.tls = {
                    enabled: true,
                    server_name: cleanSni4,
                    utls: { fingerprint: q4.fp || 'firefox' },
                    reality: { enabled: true, public_key: q4.pbk || '' }
                };
                if (typeof q4.sid !== 'undefined') outbound4.tls.reality.short_id = q4.sid;
                if (typeof q4.spx !== 'undefined') outbound4.tls.reality.spider_x = q4.spx;
            } else if (q4.security !== 'none') {
                outbound4.tls = { enabled: true, server_name: cleanSni4 };
                if (q4.fp) outbound4.tls.utls = { fingerprint: q4.fp };
                if (isTruthyFlag(q4.allowInsecure) || isTruthyFlag(q4.insecure)) {
                    outbound4.tls.insecure = true;
                }
            }
            if (q4.alpn && outbound4.tls) {
                outbound4.tls.alpn = q4.alpn.split(',').map(function(s) { return s.trim(); });
            }
            return outbound4;
        } catch (e) { return null; }
    }

    if (text.indexOf('ss://') === 0) {
        try {
            var u5 = urlModule.parse(text); var authStr = u5.auth || ''; var method = '', pass = '';
            if (authStr.indexOf(':') !== -1) {
                var parts = authStr.split(':'); method = decodeURIComponent(parts[0]); pass = decodeURIComponent(parts.slice(1).join(':'));
            } else {
                var b64 = decodeBase64(authStr);
                if (b64.indexOf(':') !== -1) { var parts2 = b64.split(':'); method = parts2[0]; pass = parts2.slice(1).join(':'); }
            }
            return { type: 'shadowsocks', server: u5.hostname, server_port: parseInt(u5.port, 10) || 8388, method: method || 'aes-256-gcm', password: pass };
        } catch (e) { return null; }
    }

    if (/^(socks5h?|socks):\/\//i.test(text)) {
        try {
            return parseSocksUri(text);
        } catch (e) { return null; }
    }

    return null;
}

module.exports = {
    decodeBase64: decodeBase64,
    unwrapDeeplink: unwrapDeeplink,
    extractVmessName: extractVmessName,
    extractSocksName: extractSocksName,
    extractJsonName: extractJsonName,
    expandJsonProfiles: expandJsonProfiles,
    serializeJsonProfile: serializeJsonProfile,
    convertJsonToUri: convertJsonToUri,
    UniversalParser: UniversalParser
};
