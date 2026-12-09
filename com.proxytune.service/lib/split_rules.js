'use strict';

var fs = require('fs');

function normalizeDomainEntry(raw) {
    if (typeof raw !== 'string') return null;
    var s = raw.trim().toLowerCase();
    if (!s) return null;

    var prefix = 'domain:';
    var hasExplicitDomainPrefix = false;
    if (s.indexOf('domain:') === 0) {
        prefix = 'domain:';
        s = s.substring(7);
        hasExplicitDomainPrefix = true;
    } else if (s.indexOf('full:') === 0) {
        prefix = 'full:';
        s = s.substring(5);
    } else if (s.indexOf('keyword:') === 0) {
        prefix = 'keyword:';
        s = s.substring(8);
    } else {
        s = s.replace(/^https?:\/\//, '');
        var slashIdx = s.indexOf('/');
        if (slashIdx !== -1) s = s.substring(0, slashIdx);
        var colonIdx = s.indexOf(':');
        if (colonIdx !== -1) s = s.substring(0, colonIdx);
        s = s.replace(/^\*\./, '').replace(/^\.+/, '').replace(/\.+$/, '');
    }

    if (!s || s.length > 253) return null;
    if (prefix === 'keyword:') {
        if (!/^[a-z0-9._-]+$/.test(s)) return null;
        return prefix + s;
    }

    // Разрешаем целые доменные зоны (например domain:ru, domain:su, domain:xn--p1ai)
    if (hasExplicitDomainPrefix && /^[a-z0-9-]{2,63}$/.test(s) && s.charAt(0) !== '-' && s.charAt(s.length - 1) !== '-') {
        return prefix + s;
    }

    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s)) return null;
    return prefix + s;
}

function cleanDomainList(list) {
    var cleaned = [];
    if (!Array.isArray(list)) return cleaned;
    for (var i = 0; i < list.length; i++) {
        var d = normalizeDomainEntry(list[i]);
        if (d && cleaned.indexOf(d) === -1) cleaned.push(d);
    }
    return cleaned;
}

function validateRulesDb(obj) {
    if (!obj || typeof obj !== 'object') return false;
    if (typeof obj.version !== 'string' || !obj.version.trim()) return false;
    if (!Array.isArray(obj.groups) || obj.groups.length === 0) return false;

    var validCount = 0;
    for (var i = 0; i < obj.groups.length; i++) {
        var g = obj.groups[i];
        if (!g || !Array.isArray(g.domains)) continue;
        for (var j = 0; j < g.domains.length; j++) {
            if (normalizeDomainEntry(g.domains[j])) validCount++;
        }
    }
    return validCount > 0;
}

function createSplitRules(ctx) {
    var DEFAULT_RULES_FILE = __dirname + '/split-rules-default.json';
    var CONFIG_FILE = ctx.SAVE_PATH + '/split_config.json';

    function loadConfig() {
        var cfg = { enabled: false, customDomains: [], disabledDomains: [] };
        try {
            if (fs.existsSync(CONFIG_FILE)) {
                var parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
                if (parsed && typeof parsed === 'object') {
                    cfg.enabled = !!parsed.enabled;
                    cfg.customDomains = cleanDomainList(parsed.customDomains);
                    cfg.disabledDomains = cleanDomainList(parsed.disabledDomains);
                }
            }
        } catch (e) {}
        return cfg;
    }

    function saveConfig(cfg) {
        var safeCfg = {
            enabled: !!(cfg && cfg.enabled),
            customDomains: cleanDomainList(cfg && cfg.customDomains),
            disabledDomains: cleanDomainList(cfg && cfg.disabledDomains)
        };
        var tmpFile = CONFIG_FILE + '.tmp';
        fs.writeFileSync(tmpFile, JSON.stringify(safeCfg, null, 2));
        fs.renameSync(tmpFile, CONFIG_FILE);
        return safeCfg;
    }

    function loadRulesDb() {
        try {
            var def = JSON.parse(fs.readFileSync(DEFAULT_RULES_FILE, 'utf8'));
            if (validateRulesDb(def)) {
                return { db: def, source: 'default' };
            }
        } catch (e) {}

        return { db: { version: 'none', groups: [] }, source: 'none' };
    }

    function collectDomains(db, customDomains, disabledDomains) {
        var result = [];
        var seen = {};
        var disabledMap = {};

        if (Array.isArray(disabledDomains)) {
            for (var d = 0; d < disabledDomains.length; d++) {
                var normDis = normalizeDomainEntry(disabledDomains[d]);
                if (normDis) disabledMap[normDis] = true;
            }
        }

        function addItem(raw, checkDisabled) {
            var norm = normalizeDomainEntry(raw);
            if (!norm || seen[norm]) return;
            if (checkDisabled && disabledMap[norm]) return;
            seen[norm] = true;
            result.push(norm);
        }

        if (db && Array.isArray(db.groups)) {
            for (var i = 0; i < db.groups.length; i++) {
                var group = db.groups[i];
                if (!group || !Array.isArray(group.domains)) continue;
                for (var j = 0; j < group.domains.length; j++) {
                    addItem(group.domains[j], true);
                }
            }
        }

        if (Array.isArray(customDomains)) {
            for (var k = 0; k < customDomains.length; k++) {
                addItem(customDomains[k], false);
            }
        }

        return result;
    }

    function getEffectiveDomains() {
        var cfg = loadConfig();
        if (!cfg.enabled) return [];
        var loaded = loadRulesDb();
        return collectDomains(loaded.db, cfg.customDomains, cfg.disabledDomains);
    }

    function getStatus() {
        var cfg = loadConfig();
        var loaded = loadRulesDb();
        var allDomains = collectDomains(loaded.db, cfg.customDomains, cfg.disabledDomains);
        return {
            enabled: cfg.enabled,
            version: loaded.db.version || 'unknown',
            source: loaded.source,
            domainCount: allDomains.length,
            groupsCount: loaded.db.groups ? loaded.db.groups.length : 0,
            groups: loaded.db.groups || [],
            customDomains: cfg.customDomains,
            disabledDomains: cfg.disabledDomains
        };
    }

    function setEnabled(flag) {
        var cfg = loadConfig();
        cfg.enabled = !!flag;
        saveConfig(cfg);
        return getStatus();
    }

    function setCustomDomains(list) {
        var cfg = loadConfig();
        cfg.customDomains = Array.isArray(list) ? list : [];
        saveConfig(cfg);
        return getStatus();
    }

    function setDisabledDomains(list) {
        var cfg = loadConfig();
        cfg.disabledDomains = Array.isArray(list) ? list : [];
        saveConfig(cfg);
        return getStatus();
    }

    // Заглушка на случай, если в service.js ещё остался маршрут /update-split-rules
    function updateFromRemote(callback) {
        if (typeof callback === 'function') {
            callback(new Error('Онлайн-обновление базы отключено'));
        }
    }

    return {
        loadConfig: loadConfig,
        getEffectiveDomains: getEffectiveDomains,
        getStatus: getStatus,
        setEnabled: setEnabled,
        setCustomDomains: setCustomDomains,
        setDisabledDomains: setDisabledDomains,
        updateFromRemote: updateFromRemote
    };
}

module.exports = {
    createSplitRules: createSplitRules
};