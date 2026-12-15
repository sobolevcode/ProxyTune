'use strict';

function isIpLiteral(host) {
    if (!host) return false;
    var s = String(host).trim();
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(s) || s.indexOf(':') !== -1;
}

function preserveDomainInStream(stream, originalHost) {
    if (!stream || !originalHost || isIpLiteral(originalHost)) return;

    if (stream.security === 'tls') {
        stream.tlsSettings = stream.tlsSettings || {};
        if (!stream.tlsSettings.serverName) {
            stream.tlsSettings.serverName = originalHost;
        }
    } else if (stream.security === 'reality') {
        stream.realitySettings = stream.realitySettings || {};
        if (!stream.realitySettings.serverName) {
            stream.realitySettings.serverName = originalHost;
        }
    }

    if (stream.wsSettings) {
        var hasWsHost = stream.wsSettings.host || (stream.wsSettings.headers && stream.wsSettings.headers.Host);
        if (!hasWsHost) stream.wsSettings.host = originalHost;
    }
    if (stream.xhttpSettings && !stream.xhttpSettings.host) {
        stream.xhttpSettings.host = originalHost;
    }
    if (stream.splithttpSettings && !stream.splithttpSettings.host) {
        stream.splithttpSettings.host = originalHost;
    }
    if (stream.httpupgradeSettings && !stream.httpupgradeSettings.host) {
        stream.httpupgradeSettings.host = originalHost;
    }
}

function applyResolvedIpToOutbound(ob, resolvedIp) {
    if (!ob || !ob.settings || !resolvedIp) return;
    var s = ob.settings;
    var originalHost = '';

    if (Array.isArray(s.vnext) && s.vnext[0] && s.vnext[0].address) {
        originalHost = String(s.vnext[0].address).trim();
        s.vnext[0].address = resolvedIp;
    } else if (Array.isArray(s.servers) && s.servers[0] && s.servers[0].address) {
        originalHost = String(s.servers[0].address).trim();
        s.servers[0].address = resolvedIp;
    } else if (s.address) {
        originalHost = String(s.address).trim();
        s.address = resolvedIp;
    } else if (Array.isArray(s.peers) && s.peers[0] && s.peers[0].endpoint) {
        var epStr = String(s.peers[0].endpoint).trim();
        var m = epStr.match(/^([a-zA-Z0-9\.\-]+):(\d+)$/);
        if (m) {
            originalHost = m[1];
            s.peers[0].endpoint = resolvedIp + ':' + m[2];
        }
    }

    if (originalHost && originalHost !== resolvedIp) {
        preserveDomainInStream(ob.streamSettings, originalHost);

        var st = ob.streamSettings;
        var xh = st && (st.xhttpSettings || st.splithttpSettings);
        var dl = xh && xh.extra && xh.extra.downloadSettings;
        if (dl && dl.address && String(dl.address).trim() === originalHost) {
            preserveDomainInStream(dl, originalHost);
            dl.address = resolvedIp;
        }
    }
}

function bindUplinkToOutbound(ob) {
    if (!ob || ob.protocol === 'blackhole' || ob.protocol === 'dns') return;

    ob.streamSettings = ob.streamSettings || {};
    var st = ob.streamSettings;
    var hasDialerProxy = !!(st.sockopt && st.sockopt.dialerProxy);

    if (!hasDialerProxy) {
        st.sockopt = st.sockopt || {};
        st.sockopt.interface = '__PROXYTUNE_UPLINK__';
    }

    var xh = st.xhttpSettings || st.splithttpSettings;
    var dl = xh && xh.extra && xh.extra.downloadSettings;
    if (dl && typeof dl === 'object') {
        var dlHasDialer = !!(dl.sockopt && dl.sockopt.dialerProxy);
        if (!dlHasDialer) {
            dl.sockopt = dl.sockopt || {};
            dl.sockopt.interface = '__PROXYTUNE_UPLINK__';
        }
    }
}

function generateXrayConfig(outbound, bindUplink, splitDomains) {
    var hasSplit = Array.isArray(splitDomains) && splitDomains.length > 0;
    var isSocksMode = (outbound.type === 'socks');

    var dnsServers = isSocksMode
        ? ['tcp://8.8.8.8', 'tcp://1.1.1.1']
        : ['8.8.8.8', '1.1.1.1', 'localhost'];
    if (hasSplit) {
        dnsServers.unshift({
            address: '77.88.8.8',
            port: 53,
            domains: splitDomains,
            skipFallback: false
        });
    }

    var routingRules = [];
    if (isSocksMode) {
        routingRules.push({ type: 'field', inboundTag: ['tun-in'], port: '53', outboundTag: 'dns-out' });
    }
    routingRules.push({ type: 'field', network: 'udp', port: '443', outboundTag: 'block' });
    routingRules.push({ type: 'field', ip: ['::/0'], outboundTag: 'block' });
    routingRules.push({ type: 'field', ip: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8'], outboundTag: 'direct' });

    if (hasSplit) {
        routingRules.push({ type: 'field', ip: ['77.88.8.8', '77.88.8.1'], outboundTag: 'direct' });
        routingRules.push({ type: 'field', domain: splitDomains, outboundTag: 'direct' });
    }

    var config = {
        log: { loglevel: 'warning' },
        dns: {
            queryStrategy: 'UseIPv4',
            servers: dnsServers
        },
        inbounds: [{
            tag: 'tun-in',
            protocol: 'tun',
            settings: {
                name: 'tun0',
                mtu: 1500
            },
            sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'], routeOnly: false }
        }],
        outbounds: [],
        policy: {
            levels: { '8': { connIdle: 300, downlinkOnly: 1, handshake: 4, uplinkOnly: 1 } },
            system: { statsOutboundUplink: true, statsOutboundDownlink: true }
        },
        routing: {
            domainStrategy: 'IPIfNonMatch',
            rules: routingRules
        }
    };

    if (outbound.type === 'xray_json' && Array.isArray(outbound.outbounds) && outbound.outbounds.length > 0) {
        var clonedOutbounds = JSON.parse(JSON.stringify(outbound.outbounds));
        var targetIdx = (typeof outbound.target_outbound_index === 'number' && clonedOutbounds[outbound.target_outbound_index])
            ? outbound.target_outbound_index
            : 0;
        if (outbound.server) {
            applyResolvedIpToOutbound(clonedOutbounds[targetIdx], outbound.server);
        }
        for (var ji = 0; ji < clonedOutbounds.length; ji++) {
            config.outbounds.push(clonedOutbounds[ji]);
        }
    } else {
        var mainOutbound = { protocol: outbound.type, settings: {}, tag: 'proxy' };
        mainOutbound.mux = { concurrency: -1, enabled: false };

        var netType = 'tcp';
        if (outbound.transport) {
            netType = outbound.transport.type;
            if (netType === 'splithttp') { netType = 'xhttp'; }
        }

        if (outbound.type === 'vless') {
            var finalFlow = outbound.flow || '';
            var finalEncryption = outbound.encryption || 'none';
            mainOutbound.settings.vnext = [{ address: outbound.server, port: outbound.server_port, users: [{ id: outbound.uuid, encryption: finalEncryption, flow: finalFlow, level: 8 }] }];
        } else if (outbound.type === 'vmess') {
            mainOutbound.settings.vnext = [{ address: outbound.server, port: outbound.server_port, users: [{ id: outbound.uuid, alterId: outbound.alter_id || 0, security: outbound.security || 'auto', level: 8 }] }];
        } else if (outbound.type === 'trojan') {
            mainOutbound.settings.servers = [{ address: outbound.server, port: outbound.server_port, password: outbound.password, level: 8 }];
        } else if (outbound.type === 'shadowsocks') {
            mainOutbound.settings.servers = [{ address: outbound.server, port: outbound.server_port, method: outbound.method, password: outbound.password, level: 8 }];
        } else if (outbound.type === 'socks') {
            mainOutbound.settings.servers = [{ address: outbound.server, port: outbound.server_port, level: 8 }];
            if (outbound.username || outbound.password) {
                mainOutbound.settings.servers[0].users = [{ user: outbound.username || '', pass: outbound.password || '', level: 8 }];
            }
        }

        var stream = {
            network: netType,
            security: outbound.tls ? (outbound.tls.reality ? 'reality' : 'tls') : 'none'
        };

        if (netType === 'tcp') { stream.tcpSettings = { header: { type: 'none' } }; }

        if (outbound.tls) {
            if (outbound.tls.reality) {
                stream.realitySettings = {
                    fingerprint: outbound.tls.utls ? outbound.tls.utls.fingerprint : 'firefox',
                    serverName: outbound.tls.server_name,
                    publicKey: outbound.tls.reality.public_key
                };
                if (outbound.tls.reality.short_id) stream.realitySettings.shortId = outbound.tls.reality.short_id;
                if (outbound.tls.reality.spider_x && outbound.tls.reality.spider_x !== '/') stream.realitySettings.spiderX = outbound.tls.reality.spider_x;
            } else {
                stream.tlsSettings = { serverName: outbound.tls.server_name };
                if (outbound.tls.utls) stream.tlsSettings.fingerprint = outbound.tls.utls.fingerprint;
                if (outbound.tls.alpn) stream.tlsSettings.alpn = outbound.tls.alpn;
                if (outbound.tls.insecure) stream.tlsSettings.allowInsecure = true;
            }
        }

        if (outbound.transport) {
            if (outbound.transport.type === 'ws') {
                stream.wsSettings = { path: outbound.transport.path || '/' };
                var wsHost = outbound.transport.host || (outbound.transport.headers && outbound.transport.headers.Host);
                if (Array.isArray(wsHost)) wsHost = wsHost[0];
                if (wsHost) stream.wsSettings.host = wsHost;
            } else if (outbound.transport.type === 'grpc') {
                stream.grpcSettings = { serviceName: outbound.transport.service_name || '', multiMode: outbound.transport.multi_mode || false };
            } else if (outbound.transport.type === 'xhttp' || outbound.transport.type === 'splithttp') {
                var xhttpCfg = {
                    path: outbound.transport.path || '/',
                    host: outbound.transport.host ? outbound.transport.host[0] : ''
                };
                if (outbound.transport.mode) xhttpCfg.mode = outbound.transport.mode;
                if (outbound.transport.extra && typeof outbound.transport.extra === 'object') {
                    xhttpCfg.extra = outbound.transport.extra;
                }
                stream.xhttpSettings = xhttpCfg;
            } else if (outbound.transport.type === 'httpupgrade') {
                stream.httpupgradeSettings = { path: outbound.transport.path || '/', host: outbound.transport.host ? outbound.transport.host[0] : '' };
            }
        }

        mainOutbound.streamSettings = stream;
        config.outbounds.push(mainOutbound);
    }

    var directOutbound = { protocol: 'freedom', tag: 'direct' };
    if (hasSplit) {
        directOutbound.streamSettings = {
            sockopt: {
                domainStrategy: 'UseIPv4'
            }
        };
    }

    config.outbounds.push(directOutbound);
    config.outbounds.push({ protocol: 'blackhole', tag: 'block' });
    if (isSocksMode) {
        config.outbounds.push({ protocol: 'dns', tag: 'dns-out' });
    }

    if (bindUplink) {
        for (var oi = 0; oi < config.outbounds.length; oi++) {
            bindUplinkToOutbound(config.outbounds[oi]);
        }
    }

    return config;
}

module.exports = {
    generateXrayConfig: generateXrayConfig
};
