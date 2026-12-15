'use strict';

var fs = require('fs');
var dns = require('dns');
var parsers = require('./parsers');
var xrayConfig = require('./xray_config');

function createVpnScripts(ctx) {
    var RPFILTER_BACKUP_FILE = ctx.RPFILTER_BACKUP_FILE || (ctx.RUNTIME_PATH + '/rpfilter-before');

    // === ЗАПАСНАЯ КОМАНДА ЧИСТОЙ ОСТАНОВКИ ===
    function buildStopCommand(withLog) {
        var cmds = [];
        if (withLog) {
            cmds.push('echo "[STOP] Запуск резервной остановки..." >> ' + ctx.START_LOG + ' 2>/dev/null');
        }
        cmds.push('touch ' + ctx.DIE_FLAG);
        cmds.push('WP=$(cat ' + ctx.WATCHDOG_PID_FILE + ' 2>/dev/null); if [ -n "$WP" ]; then kill -9 $WP 2>/dev/null; fi');
        cmds.push('XP=$(cat ' + ctx.PID_FILE + ' 2>/dev/null); if [ -n "$XP" ]; then kill $XP 2>/dev/null; sleep 1; kill -9 $XP 2>/dev/null; fi');
        cmds.push('killall -9 ' + ctx.xrayExec + ' ' + ctx.awgGoExec + ' 2>/dev/null');
        cmds.push('ip link delete tun0 2>/dev/null');
        cmds.push('ip link delete awg0 2>/dev/null');
        cmds.push('rm -f /var/run/wireguard/awg0.sock 2>/dev/null');
        cmds.push('iptables -t nat -D POSTROUTING -o tun0 -j MASQUERADE 2>/dev/null');
        cmds.push('iptables -t nat -D POSTROUTING -o awg0 -j MASQUERADE 2>/dev/null');
        cmds.push('if [ -f ' + ctx.IPV6_BACKUP_FILE + ' ]; then while read key val; do if [ -n "$key" ] && [ -n "$val" ]; then sysctl -w "$key=$val" >/dev/null 2>&1; fi; done < ' + ctx.IPV6_BACKUP_FILE + '; rm -f ' + ctx.IPV6_BACKUP_FILE + '; fi');
        cmds.push('if [ -f ' + RPFILTER_BACKUP_FILE + ' ]; then while read key val; do if [ -n "$key" ] && [ -n "$val" ]; then sysctl -w "$key=$val" >/dev/null 2>&1; fi; done < ' + RPFILTER_BACKUP_FILE + '; rm -f ' + RPFILTER_BACKUP_FILE + '; fi');
        cmds.push('ER=$(cat ' + ctx.ENDPOINT_ROUTE_FILE + ' 2>/dev/null); if [ -n "$ER" ]; then ip route del $ER 2>/dev/null; fi');
        cmds.push('rm -f ' + ctx.RUN_FLAG + ' ' + ctx.PID_FILE + ' ' + ctx.WATCHDOG_PID_FILE + ' ' + ctx.ENDPOINT_ROUTE_FILE + ' ' + ctx.DIE_FLAG);
        if (withLog) {
            cmds.push('echo "[STOP] Выполнена остановка VPN" >> ' + ctx.START_LOG + ' 2>/dev/null');
        }
        cmds.push('true');
        return cmds.join('; ');
    }

    // === WATCHDOG С МГНОВЕННОЙ ОСТАНОВКОЙ ПО DIE_FLAG (работает от root) ===
    function writeWatchdog() {
        var wdCmds = [
            '#!/bin/sh',
            'TICK=0',
            'cleanup_all() {',
            '  P_PID=$(cat ' + ctx.PID_FILE + ' 2>/dev/null)',
            '  if [ -n "$P_PID" ]; then kill $P_PID 2>/dev/null; sleep 1; kill -9 $P_PID 2>/dev/null; fi',
            '  killall -9 ' + ctx.xrayExec + ' ' + ctx.awgGoExec + ' 2>/dev/null',
            '  ip link delete tun0 2>/dev/null',
            '  ip link delete awg0 2>/dev/null',
            '  rm -f /var/run/wireguard/awg0.sock 2>/dev/null',
            '  iptables -t nat -D POSTROUTING -o tun0 -j MASQUERADE 2>/dev/null',
            '  iptables -t nat -D POSTROUTING -o awg0 -j MASQUERADE 2>/dev/null',
            '  if [ -f ' + ctx.IPV6_BACKUP_FILE + ' ]; then',
            '    while read key val; do',
            '      if [ -n "$key" ] && [ -n "$val" ]; then sysctl -w "$key=$val" >/dev/null 2>&1; fi',
            '    done < ' + ctx.IPV6_BACKUP_FILE,
            '    rm -f ' + ctx.IPV6_BACKUP_FILE,
            '  fi',
            '  if [ -f ' + RPFILTER_BACKUP_FILE + ' ]; then',
            '    while read key val; do',
            '      if [ -n "$key" ] && [ -n "$val" ]; then sysctl -w "$key=$val" >/dev/null 2>&1; fi',
            '    done < ' + RPFILTER_BACKUP_FILE,
            '    rm -f ' + RPFILTER_BACKUP_FILE,
            '  fi',
            '  ER=$(cat ' + ctx.ENDPOINT_ROUTE_FILE + ' 2>/dev/null)',
            '  if [ -n "$ER" ]; then ip route del $ER 2>/dev/null; fi',
            '  rm -f ' + ctx.RUN_FLAG + ' ' + ctx.PID_FILE + ' ' + ctx.WATCHDOG_PID_FILE + ' ' + ctx.ENDPOINT_ROUTE_FILE + ' ' + ctx.DIE_FLAG,
            '}',
            'while true; do',
            '  if [ -f ' + ctx.DIE_FLAG + ' ]; then',
            '    echo \'[WATCHDOG] Получен сигнал на остановку (DIE_FLAG)\' >> ' + ctx.START_LOG,
            '    cleanup_all',
            '    echo \'[STOP] VPN успешно остановлен (Watchdog)\' >> ' + ctx.START_LOG,
            '    exit 0',
            '  fi',
            '  TICK=$((TICK+1))',
            '  if [ $TICK -ge 5 ]; then',
            '    TICK=0',
            '    P_PID=$(cat ' + ctx.PID_FILE + ' 2>/dev/null)',
            '    if [ -z "$P_PID" ] || ! kill -0 $P_PID 2>/dev/null; then',
            '      echo \'[WATCHDOG] КРИТИЧЕСКИЙ СБОЙ: Процесс ядра мертв! Очистка...\' >> ' + ctx.START_LOG,
            '      cleanup_all',
            '      exit 1',
            '    fi',
            '  fi',
            '  sleep 1',
            'done'
        ].join('\n');
        try {
            fs.writeFileSync(ctx.WATCHDOG_SCRIPT, wdCmds);
            try { fs.chmodSync(ctx.WATCHDOG_SCRIPT, 493); } catch (ce) {}
            return true;
        } catch (e) {
            return false;
        }
    }

    // === ГЕНЕРАЦИЯ СТАРТОВОГО СКРИПТА ===
    function prepareStartScript(link, callback) {
        var outbound = parsers.UniversalParser(link);
        if (!outbound) return callback(new Error('Добавьте ссылку или JSON вашего VPN-провайдера'));

        if (outbound.unsupported_transport) {
            return callback(new Error('Транспорт "' + outbound.unsupported_transport + '" удалён в Xray 26 и не поддерживается'));
        }

        var serverHostname = outbound.server || '';
        if (!/^[a-zA-Z0-9._:-]+$/.test(serverHostname)) {
            return callback(new Error('Недопустимое имя VPN-сервера'));
        }

        dns.lookup(serverHostname, 4, function(err, address) {
            if (err || !address) {
                return callback(new Error('Ошибка DNS: не удалось определить IP для ' + serverHostname));
            }

            var resolvedIp = address;
            outbound.server = resolvedIp;

            try {
                if (!writeWatchdog()) {
                    return callback(new Error('Не удалось создать watchdog.sh'));
                }

                var startCmds = [];
                startCmds.push('#!/bin/sh');
                startCmds.push('echo \'========================================\' > ' + ctx.START_LOG);
                startCmds.push('chmod 644 ' + ctx.START_LOG + ' 2>/dev/null || true');
                startCmds.push('echo \'ProxyTune VPN START - \' $(date) >> ' + ctx.START_LOG);
                startCmds.push('if ip route | grep -E \'^(0.0.0.0/1|128.0.0.0/1)\' | grep -v -E \'dev (tun0|awg0) \' >/dev/null; then echo \'[ERROR] Остановите другой VPN перед запуском\' >> ' + ctx.START_LOG + '; exit 1; fi');
                startCmds.push('VPN_START_OK=0');
                startCmds.push('cleanup_failed_start() { if [ "$VPN_START_OK" != "1" ]; then ' + buildStopCommand(false) + '; fi; }');
                startCmds.push('trap cleanup_failed_start EXIT');
                startCmds.push('echo \'========================================\' >> ' + ctx.START_LOG);

                startCmds.push('WP=$(cat ' + ctx.WATCHDOG_PID_FILE + ' 2>/dev/null); if [ -n "$WP" ]; then kill -9 $WP 2>/dev/null || true; fi');
                startCmds.push('OLD_PID=$(cat ' + ctx.PID_FILE + ' 2>/dev/null)');
                startCmds.push('if [ -n "$OLD_PID" ]; then kill -9 $OLD_PID 2>/dev/null || true; fi');
                startCmds.push('killall -9 ' + ctx.xrayExec + ' ' + ctx.awgGoExec + ' 2>/dev/null || true');
                startCmds.push('ip link delete tun0 2>/dev/null || true');
                startCmds.push('ip link delete awg0 2>/dev/null || true');
                startCmds.push('rm -f /var/run/wireguard/awg0.sock 2>/dev/null || true');
                startCmds.push('iptables -t nat -D POSTROUTING -o tun0 -j MASQUERADE 2>/dev/null || true');
                startCmds.push('iptables -t nat -D POSTROUTING -o awg0 -j MASQUERADE 2>/dev/null || true');
                startCmds.push('rm -f ' + ctx.DIE_FLAG + ' ' + ctx.RUN_FLAG + ' ' + ctx.PID_FILE + ' ' + ctx.WATCHDOG_PID_FILE + ' ' + ctx.RUNTIME_PATH + '/xray.log');

                // Подготовка драйвера и узла /dev/net/tun (актуально для webOS 3.4 - 4.x)
                startCmds.push('modprobe tun 2>/dev/null || true');
                startCmds.push('mkdir -p /dev/net 2>/dev/null || true');
                startCmds.push('[ -c /dev/net/tun ] || mknod /dev/net/tun c 10 200 2>/dev/null || true');
                startCmds.push('chmod 666 /dev/net/tun 2>/dev/null || true');
                startCmds.push('if [ -r /proc/misc ] && ! grep -q "tun" /proc/misc 2>/dev/null; then echo \'[ERROR] Ядро ТВ не поддерживает драйвер TUN (/dev/net/tun)\' >> ' + ctx.START_LOG + '; exit 1; fi');

                startCmds.push('echo \'[INFO] Proxy Host: ' + serverHostname + '\' >> ' + ctx.START_LOG);
                startCmds.push('echo \'[INFO] Resolved IP: ' + resolvedIp + '\' >> ' + ctx.START_LOG);

                // Не трогаем lo, чтобы не ломать локальные службы webOS
                startCmds.push('if [ ! -f ' + ctx.IPV6_BACKUP_FILE + ' ]; then for key in net.ipv6.conf.all.disable_ipv6 net.ipv6.conf.default.disable_ipv6; do VAL=$(sysctl -n $key 2>/dev/null); if [ -n "$VAL" ]; then echo "$key $VAL"; fi; done > ' + ctx.IPV6_BACKUP_FILE + '; fi');
                startCmds.push('sysctl -w net.ipv6.conf.all.disable_ipv6=1 >/dev/null 2>&1 || true');
                startCmds.push('sysctl -w net.ipv6.conf.default.disable_ipv6=1 >/dev/null 2>&1 || true');
                startCmds.push('echo \'[OK] Протокол IPv6 отключен\' >> ' + ctx.START_LOG);

                startCmds.push('GW=$(ip route | awk \'/^default/ {for(i=1;i<=NF;i++) if($i=="via") {print $(i+1); exit}}\')');
                startCmds.push('IFACE=$(ip route | awk \'/^default/ {for(i=1;i<=NF;i++) if($i=="dev") {print $(i+1); exit}}\')');
                startCmds.push('ROUTE_INFO=$(ip route get ' + resolvedIp + ' 2>/dev/null | head -n 1)');
                startCmds.push('IS_ONLINK=0');
                startCmds.push('case "$ROUTE_INFO" in *" via "*) IS_ONLINK=0;; *" dev "*) IS_ONLINK=1;; esac');
                startCmds.push('if [ "$IS_ONLINK" = "1" ]; then');
                startCmds.push('  if [ -z "$IFACE" ]; then IFACE=$(echo "$ROUTE_INFO" | awk \'{for(i=1;i<=NF;i++) if($i=="dev") {print $(i+1); exit}}\'); fi');
                startCmds.push('  echo \'[INFO] Сервер в локальной сети (on-link), маршрут через шлюз не требуется\' >> ' + ctx.START_LOG);
                startCmds.push('elif [ -n "$GW" ] && [ -n "$IFACE" ]; then');
                startCmds.push('  (ip route replace ' + resolvedIp + ' via $GW dev $IFACE 2>/dev/null || ip route add ' + resolvedIp + ' via $GW dev $IFACE 2>/dev/null) && echo ' + resolvedIp + ' > ' + ctx.ENDPOINT_ROUTE_FILE);
                startCmds.push('elif [ -n "$IFACE" ]; then');
                startCmds.push('  (ip route replace ' + resolvedIp + ' dev $IFACE 2>/dev/null || ip route add ' + resolvedIp + ' dev $IFACE 2>/dev/null) && echo ' + resolvedIp + ' > ' + ctx.ENDPOINT_ROUTE_FILE);
                startCmds.push('else');
                startCmds.push('  (ip route replace ' + resolvedIp + ' dev eth0 2>/dev/null || ip route add ' + resolvedIp + ' dev eth0 2>/dev/null) && echo ' + resolvedIp + ' > ' + ctx.ENDPOINT_ROUTE_FILE);
                startCmds.push('fi');

                if (outbound.type === 'amneziawg') {
                    var awgConfText = outbound.raw_config.replace(
                        /^(\s*Endpoint\s*=\s*)([a-zA-Z0-9\.\-]+)(:\d+)/im,
                        '$1' + resolvedIp + '$3'
                    );
                    fs.writeFileSync(ctx.AWG_CONFIG_PATH, awgConfText);
                    startCmds.push('chmod 755 ' + ctx.BIN_AWG_GO + ' ' + ctx.BIN_AWG_TOOL);
                    startCmds.push('echo \'[START] Запуск AmneziaWG...\' >> ' + ctx.START_LOG);

                    startCmds.push('mkdir -p /var/run/wireguard 2>/dev/null || true');
                    startCmds.push('export WG_I_PREFER_BUGGY_USERSPACE_TO_POLISHED_KMOD=1');
                    startCmds.push('export AWG_I_PREFER_BUGGY_USERSPACE_TO_POLISHED_KMOD=1');
                    startCmds.push('> ' + ctx.RUNTIME_PATH + '/xray.log');
                    startCmds.push('chmod 644 ' + ctx.RUNTIME_PATH + '/xray.log 2>/dev/null || true');

                    startCmds.push('nohup ' + ctx.BIN_AWG_GO + ' -f awg0 </dev/null >> ' + ctx.RUNTIME_PATH + '/xray.log 2>&1 &');
                    startCmds.push('AWG_PID=$!');
                    startCmds.push('echo $AWG_PID > ' + ctx.PID_FILE);

                    startCmds.push('W=0; while [ $W -lt 10 ]; do');
                    startCmds.push('  if ! kill -0 $AWG_PID 2>/dev/null; then echo \'[ERROR] AmneziaWG упал сразу после запуска!\' >> ' + ctx.START_LOG + '; exit 1; fi');
                    startCmds.push('  if ip link show awg0 >/dev/null 2>&1; then break; fi');
                    startCmds.push('  sleep 1; W=$((W+1))');
                    startCmds.push('done');

                    startCmds.push(ctx.BIN_AWG_TOOL + ' setconf awg0 ' + ctx.AWG_CONFIG_PATH + ' >> ' + ctx.START_LOG + ' 2>&1 || exit 1');
                    var awgIp = outbound.local_ip.indexOf('/') !== -1 ? outbound.local_ip : (outbound.local_ip + '/24');
                    startCmds.push('ip addr add ' + awgIp + ' dev awg0 >> ' + ctx.START_LOG + ' 2>&1 || exit 1');
                    startCmds.push('ip link set awg0 mtu 1280 up >> ' + ctx.START_LOG + ' 2>&1 || exit 1');

                    startCmds.push('ip route add 0.0.0.0/1 dev awg0 >> ' + ctx.START_LOG + ' 2>&1 || exit 1');
                    startCmds.push('ip route add 128.0.0.0/1 dev awg0 >> ' + ctx.START_LOG + ' 2>&1 || exit 1');
                    startCmds.push('iptables -t nat -A POSTROUTING -o awg0 -j MASQUERADE 2>/dev/null || true');
                    startCmds.push('echo \'[OK] Интерфейс awg0 поднят и настроен\' >> ' + ctx.START_LOG);
                } else {
                    var splitDomains = (typeof ctx.getSplitDomains === 'function') ? ctx.getSplitDomains() : [];
                    fs.writeFileSync(ctx.CONFIG_PATH, JSON.stringify(xrayConfig.generateXrayConfig(outbound, true, splitDomains), null, 2));
                    startCmds.push('echo \'[INFO] РФ-сервисы напрямую: ' + (splitDomains.length > 0 ? ('ВКЛ (' + splitDomains.length + ' правил)') : 'ВЫКЛ') + '\' >> ' + ctx.START_LOG);
                    startCmds.push('case "$IFACE" in \'\'|*[!a-zA-Z0-9_.:-]*) echo \'[ERROR] Не удалось определить сетевой интерфейс (IFACE)\' >> ' + ctx.START_LOG + '; exit 1;; esac');
                    startCmds.push('if [ ! -f ' + RPFILTER_BACKUP_FILE + ' ]; then for key in net.ipv4.conf.all.rp_filter net.ipv4.conf.default.rp_filter net.ipv4.conf.$IFACE.rp_filter; do VAL=$(sysctl -n $key 2>/dev/null); if [ -n "$VAL" ]; then echo "$key $VAL"; fi; done > ' + RPFILTER_BACKUP_FILE + '; fi');
                    startCmds.push('sysctl -w net.ipv4.conf.all.rp_filter=0 >/dev/null 2>&1 || true');
                    startCmds.push('sysctl -w net.ipv4.conf.default.rp_filter=0 >/dev/null 2>&1 || true');
                    startCmds.push('sysctl -w net.ipv4.conf.$IFACE.rp_filter=0 >/dev/null 2>&1 || true');
                    startCmds.push('echo \'[OK] Отключен rp_filter для direct-маршрутизации (uplink: \'$IFACE\')\' >> ' + ctx.START_LOG);
                    startCmds.push('sed "s/__PROXYTUNE_UPLINK__/$IFACE/g" ' + ctx.CONFIG_PATH + ' > ' + ctx.RUNTIME_CONFIG_PATH);
                    startCmds.push('chmod 600 ' + ctx.RUNTIME_CONFIG_PATH + ' 2>/dev/null || true');
                    startCmds.push('chmod 755 ' + ctx.BIN_XRAY);

                    startCmds.push('echo \'[INFO] Проверка конфигурации Xray...\' >> ' + ctx.START_LOG);
                    startCmds.push(ctx.BIN_XRAY + ' run -test -config ' + ctx.RUNTIME_CONFIG_PATH + ' >> ' + ctx.START_LOG + ' 2>&1');
                    startCmds.push('if [ $? -ne 0 ]; then exit 1; fi');

                    startCmds.push('echo \'[START] Запуск Xray...\' >> ' + ctx.START_LOG);
                    startCmds.push('> ' + ctx.RUNTIME_PATH + '/xray.log');
                    startCmds.push('chmod 644 ' + ctx.RUNTIME_PATH + '/xray.log 2>/dev/null || true');
                    startCmds.push('nohup ' + ctx.BIN_XRAY + ' run -config ' + ctx.RUNTIME_CONFIG_PATH + ' </dev/null > ' + ctx.RUNTIME_PATH + '/xray.log 2>&1 &');
                    startCmds.push('X_PID=$!');
                    startCmds.push('echo $X_PID > ' + ctx.PID_FILE);

                    startCmds.push('W=0; while [ $W -lt 10 ]; do');
                    startCmds.push('  if ! kill -0 $X_PID 2>/dev/null; then echo \'[ERROR] Xray упал сразу после запуска! Порт занят или ошибка конфига.\' >> ' + ctx.START_LOG + '; exit 1; fi');
                    startCmds.push('  if ip link show tun0 >/dev/null 2>&1; then break; fi');
                    startCmds.push('  sleep 1; W=$((W+1))');
                    startCmds.push('done');

                    startCmds.push('ip link set tun0 mtu 1500 up >> ' + ctx.START_LOG + ' 2>&1 || exit 1');
                    startCmds.push('ip addr add 198.18.0.1/24 dev tun0 >> ' + ctx.START_LOG + ' 2>&1 || exit 1');
                    startCmds.push('ip route add 0.0.0.0/1 dev tun0 >> ' + ctx.START_LOG + ' 2>&1 || exit 1');
                    startCmds.push('ip route add 128.0.0.0/1 dev tun0 >> ' + ctx.START_LOG + ' 2>&1 || exit 1');
                    startCmds.push('iptables -t nat -A POSTROUTING -o tun0 -j MASQUERADE 2>/dev/null || true');
                    startCmds.push('echo \'[OK] Интерфейс tun0 поднят и настроен (uplink: \'$IFACE\')\' >> ' + ctx.START_LOG);
                }

                startCmds.push('VPN_START_OK=1');
                startCmds.push('touch ' + ctx.RUN_FLAG);
                startCmds.push('chmod 644 ' + ctx.RUN_FLAG + ' 2>/dev/null || true');
                startCmds.push('nohup sh ' + ctx.WATCHDOG_SCRIPT + ' </dev/null >> ' + ctx.START_LOG + ' 2>&1 &');
                startCmds.push('echo $! > ' + ctx.WATCHDOG_PID_FILE);
                startCmds.push('echo \'========================================\' >> ' + ctx.START_LOG);
                startCmds.push('echo \'[OK] VPN УСПЕШНО ЗАПУЩЕН!\' >> ' + ctx.START_LOG);

                fs.writeFileSync(ctx.START_SCRIPT, startCmds.join('\n'));
                try { fs.chmodSync(ctx.START_SCRIPT, 493); } catch (ce) {}
                callback(null, 'sh ' + ctx.START_SCRIPT);
            } catch (innerE) {
                callback(innerE);
            }
        });
    }

    return {
        buildStopCommand: buildStopCommand,
        writeWatchdog: writeWatchdog,
        prepareStartScript: prepareStartScript
    };
}

module.exports = {
    createVpnScripts: createVpnScripts
};
