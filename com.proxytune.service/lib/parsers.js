'use strict';

var urlModule = require('url');

function decodeBase64(str) {
    try {
        if (typeof Buffer.from === 'function') {
            return Buffer.from(str, 'base64').toString('utf8');
        } else {
            return new Buffer(str, 'base64').toString('utf8');
        }
    } catch (e) { return ''; }
}

function isGenericTag(tag) {
    if (!tag) return true;
    return /^(proxy|out|outbound|direct|default|main|server|node|vless|trojan|ss|shadowsocks)([-_\s]?\d+)?$/i.test(String(tag).trim());
}

function expandJsonProfiles(value) {
    var source = Array.isArray(value) ? value : [value];
    var expanded = [];
    for (var si = 0; si < source.length; si++) {
        var item = source[si];
        var outs = (item && item.outbounds) || [];
        var proxyOuts = [];
        for (var oi = 0; oi < outs.length; oi++) {
            if (outs[oi] && /^(vless|trojan|shadowsocks)$/.test(outs[oi].protocol)) {
                proxyOuts.push(outs[oi]);
            }
        }
        if (proxyOuts.length === 0) {
            expanded.push(item);
            continue;
        }
        var baseName = (item && (item.remarks || item.remark || (item.meta && item.meta.serverDescription))) || '';
        baseName = String(baseName).trim();

        for (var pi = 0; pi < proxyOuts.length; pi++) {
            var tag = proxyOuts[pi].tag ? String(proxyOuts[pi].tag).trim() : '';
            var finalName = '';

            if (proxyOuts.length === 1) {
                finalName = (baseName && (!isGenericTag(baseName) || isGenericTag(tag))) ? baseName : (tag || baseName);
            } else if (baseName) {
                finalName = !isGenericTag(tag)
                    ? (baseName + ' (' + tag + ')')
                    : (pi === 0 ? baseName : (baseName + ' #' + (pi + 1)));
            } else {
                finalName = tag || ('JSON Сервер ' + (pi + 1));
            }

            expanded.push({
                outbounds: [proxyOuts[pi]],
                remarks: finalName,
                meta: item.meta
            });
        }
    }
    return expanded;
}

function convertJsonToUri(jsonObj) {
    try {
        var outbounds = jsonObj.outbounds || [];
        var targetOutbound = null;
        for (var i = 0; i < outbounds.length; i++) {
            var proto = outbounds[i].protocol;
            if (proto === 'vless' || proto === 'trojan' || proto === 'shadowsocks') {
                targetOutbound = outbounds[i];
                break;
            }
        }
        if (!targetOutbound) return null;

        var protocol = targetOutbound.protocol;
        var stream = targetOutbound.streamSettings || {};
        var network = stream.network === 'raw' ? 'tcp' : (stream.network || 'tcp');
        var security = stream.security || 'none';

        var address = '', port = 443, passwordOrId = '', flow = '', method = '';

        if (protocol === 'vless') {
            var vnext = targetOutbound.settings && targetOutbound.settings.vnext && targetOutbound.settings.vnext[0];
            if (!vnext) return null;
            address = vnext.address; port = vnext.port;
            passwordOrId = vnext.users && vnext.users[0] && vnext.users[0].id;
            flow = (vnext.users && vnext.users[0] && vnext.users[0].flow) || '';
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
            }

            if (stream.grpcSettings) {
                if (stream.grpcSettings.serviceName) uri += '&serviceName=' + encodeURIComponent(stream.grpcSettings.serviceName);
                if (stream.grpcSettings.multiMode) uri += '&mode=multi';
            }
            if (network === 'ws' && stream.wsSettings) {
                if (stream.wsSettings.path) uri += '&path=' + encodeURIComponent(stream.wsSettings.path);
                if (stream.wsSettings.headers && stream.wsSettings.headers.Host) uri += '&host=' + encodeURIComponent(stream.wsSettings.headers.Host);
            }
            var extraTransport = stream.xhttpSettings || stream.splithttpSettings || stream.httpupgradeSettings;
            if (extraTransport) {
                if (extraTransport.path) uri += '&path=' + encodeURIComponent(extraTransport.path);
                if (extraTransport.host) uri += '&host=' + encodeURIComponent(extraTransport.host);
            }
        }

        var remarks = jsonObj.remarks || jsonObj.remark || (jsonObj.meta && jsonObj.meta.serverDescription) || ('JSON ' + protocol.toUpperCase());
        uri += '#' + encodeURIComponent(remarks);
        return uri;
    } catch (e) { return null; }
}

function UniversalParser(text) {
    if (!text) return null;
    text = text.trim();

    if (text.indexOf('[Interface]') !== -1 && text.indexOf('[Peer]') !== -1) {
        try {
            var localIpMatch = text.match(/Address\s*=\s*([0-9\.\/]+)/i);
            var endpointMatch = text.match(/Endpoint\s*=\s*([a-zA-Z0-9\.\-]+):(\d+)/i);

            var cleanedConfig = text.split('\n').filter(function(line) {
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

            var rawSni = q.sni || u.hostname;
            var cleanSni = rawSni ? rawSni.split(',')[0].trim() : u.hostname;

            if (q.type === 'ws') {
                outbound.transport = { type: 'ws', path: q.path || '/', headers: { Host: q.host || cleanSni } };
            } else if (q.type === 'grpc') {
                outbound.transport = { type: 'grpc', service_name: q.serviceName || q.path || '', multi_mode: q.mode === 'multi' };
            } else if (q.type === 'xhttp' || q.type === 'http' || q.type === 'httpupgrade') {
                outbound.transport = { type: q.type, path: q.path || '/' };
                var httpHost = q.host || cleanSni;
                if (httpHost) outbound.transport.host = [httpHost];
            }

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
            }
            if (q.alpn && outbound.tls) {
                outbound.tls.alpn = q.alpn.split(',').map(function(s) { return s.trim(); });
            }
            return outbound;
        } catch (e) { return null; }
    }

    if (text.indexOf('trojan://') === 0) {
        try {
            var u4 = urlModule.parse(text, true); var q4 = u4.query;
            var outbound4 = { type: 'trojan', server: u4.hostname, server_port: parseInt(u4.port, 10) || 443, password: u4.auth || '' };

            var rawSni4 = q4.sni || u4.hostname;
            var cleanSni4 = rawSni4 ? rawSni4.split(',')[0].trim() : u4.hostname;

            if (q4.type === 'ws') {
                outbound4.transport = { type: 'ws', path: q4.path || '/', headers: { Host: q4.host || cleanSni4 } };
            } else if (q4.type === 'grpc') {
                outbound4.transport = { type: 'grpc', service_name: q4.serviceName || q4.path || '', multi_mode: q4.mode === 'multi' };
            } else if (q4.type === 'xhttp' || q4.type === 'http' || q4.type === 'httpupgrade') {
                outbound4.transport = { type: q4.type, path: q4.path || '/' };
                var httpHost4 = q4.host || cleanSni4;
                if (httpHost4) outbound4.transport.host = [httpHost4];
            }

            outbound4.tls = { enabled: true, server_name: cleanSni4 };
            if (q4.fp) outbound4.tls.utls = { fingerprint: q4.fp };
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

    if (text.indexOf('socks5://') === 0) {
        try {
            var u3 = urlModule.parse(text); var auth3 = u3.auth ? u3.auth.split(':') : ['', ''];
            return { type: 'socks', server: u3.hostname, server_port: parseInt(u3.port, 10) || 1080, username: auth3[0] ? decodeURIComponent(auth3[0]) : '', password: auth3[1] ? decodeURIComponent(auth3[1]) : '' };
        } catch (e) { return null; }
    }

    return null;
}

module.exports = {
    decodeBase64: decodeBase64,
    expandJsonProfiles: expandJsonProfiles,
    convertJsonToUri: convertJsonToUri,
    UniversalParser: UniversalParser
};