'use strict';

function generateXrayConfig(outbound, bindUplink, splitDomains) {
    var hasSplit = Array.isArray(splitDomains) && splitDomains.length > 0;

    var dnsServers = ['8.8.8.8', '1.1.1.1', 'localhost'];
    if (hasSplit) {
        dnsServers.unshift({
            address: '77.88.8.8',
            port: 53,
            domains: splitDomains,
            skipFallback: false
        });
    }

    var routingRules = [
        { type: 'field', network: 'udp', port: '443', outboundTag: 'block' },
        { type: 'field', ip: ['::/0'], outboundTag: 'block' },
        { type: 'field', ip: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8'], outboundTag: 'direct' }
    ];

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

    var mainOutbound = { protocol: outbound.type, settings: {}, tag: 'proxy' };
    mainOutbound.mux = { concurrency: -1, enabled: false };

    var netType = 'tcp';
    if (outbound.transport) {
        netType = outbound.transport.type;
        if (netType === 'xhttp') { netType = 'splithttp'; }
    }

    if (outbound.type === 'vless') {
        var finalFlow = outbound.flow || '';
        mainOutbound.settings.vnext = [{ address: outbound.server, port: outbound.server_port, users: [{ id: outbound.uuid, encryption: 'none', flow: finalFlow, level: 8 }] }];
    } else if (outbound.type === 'trojan') {
        mainOutbound.settings.servers = [{ address: outbound.server, port: outbound.server_port, password: outbound.password, level: 8 }];
    } else if (outbound.type === 'shadowsocks') {
        mainOutbound.settings.servers = [{ address: outbound.server, port: outbound.server_port, method: outbound.method, password: outbound.password, level: 8 }];
    } else if (outbound.type === 'socks') {
        mainOutbound.settings.servers = [{ address: outbound.server, port: outbound.server_port, level: 8 }];
        if (outbound.username && outbound.password) { mainOutbound.settings.servers[0].users = [{ user: outbound.username, pass: outbound.password, level: 8 }]; }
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
        }
    }

    if (outbound.transport) {
        if (outbound.transport.type === 'ws') {
            stream.wsSettings = { path: outbound.transport.path };
            if (outbound.transport.headers && outbound.transport.headers.Host) stream.wsSettings.headers = { Host: outbound.transport.headers.Host };
        } else if (outbound.transport.type === 'grpc') {
            stream.grpcSettings = { serviceName: outbound.transport.service_name || '', multiMode: outbound.transport.multi_mode || false };
        } else if (outbound.transport.type === 'xhttp' || outbound.transport.type === 'splithttp') {
            stream.splithttpSettings = { path: outbound.transport.path, host: outbound.transport.host ? outbound.transport.host[0] : '' };
        } else if (outbound.transport.type === 'httpupgrade') {
            stream.httpupgradeSettings = { path: outbound.transport.path, host: outbound.transport.host ? outbound.transport.host[0] : '' };
        }
    }

    mainOutbound.streamSettings = stream;
    config.outbounds.push(mainOutbound);

    var directOutbound = { protocol: 'freedom', tag: 'direct' };
    if (hasSplit) {
        directOutbound.settings = { domainStrategy: 'UseIPv4' };
    }
    config.outbounds.push(directOutbound);
    config.outbounds.push({ protocol: 'blackhole', tag: 'block' });

    if (bindUplink) {
        for (var oi = 0; oi < config.outbounds.length; oi++) {
            var ob = config.outbounds[oi];
            if (ob.protocol !== 'blackhole') {
                ob.streamSettings = ob.streamSettings || {};
                ob.streamSettings.sockopt = ob.streamSettings.sockopt || {};
                ob.streamSettings.sockopt.interface = '__PROXYTUNE_UPLINK__';
            }
        }
    }

    return config;
}

module.exports = {
    generateXrayConfig: generateXrayConfig
};