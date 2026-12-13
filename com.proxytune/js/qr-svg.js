function makeQrSvg(text) {
    var utf8 = unescape(encodeURIComponent(text));
    var bytes = [];
    var i;
    for (i = 0; i < utf8.length; i++) bytes.push(utf8.charCodeAt(i));

    // Версии 1..4 (EC Level L, 1 блок RS — без интерливинга)
    var versions = [
        { size: 21, data: 19, ec: 7,  align: 0  },
        { size: 25, data: 34, ec: 10, align: 18 },
        { size: 29, data: 55, ec: 15, align: 22 },
        { size: 33, data: 80, ec: 20, align: 26 }
    ];
    var v = null;
    for (i = 0; i < versions.length; i++) {
        if (bytes.length <= versions[i].data - 2) { v = versions[i]; break; }
    }
    if (!v) return '';

    // 1. Поток битов (Byte mode 0100 + длина + данные + паддинг)
    var bits = [];
    function pushBits(val, len) {
        for (var b = len - 1; b >= 0; b--) bits.push((val >> b) & 1);
    }
    pushBits(4, 4);
    pushBits(bytes.length, 8);
    for (i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
    var maxBits = v.data * 8;
    pushBits(0, Math.min(4, maxBits - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    var dataCw = [];
    for (i = 0; i < bits.length; i += 8) {
        var byteVal = 0;
        for (var k = 0; k < 8; k++) byteVal = (byteVal << 1) | bits[i + k];
        dataCw.push(byteVal);
    }
    var pad = 0xEC;
    while (dataCw.length < v.data) {
        dataCw.push(pad);
        pad = (pad === 0xEC) ? 0x11 : 0xEC;
    }

    // 2. Коды коррекции Рида-Соломона в GF(256)
    function gfMul(a, b) {
        var res = 0;
        for (var t = 0; t < 8; t++) {
            if (b & 1) res ^= a;
            var hi = a & 0x80;
            a = (a << 1) & 0xFF;
            if (hi) a ^= 0x1D;
            b >>= 1;
        }
        return res;
    }

    var gen = [1];
    var root = 1;
    var g, j;
    for (g = 0; g < v.ec; g++) {
        var next = [];
        for (j = 0; j <= gen.length; j++) next.push(0);
        for (j = 0; j < gen.length; j++) {
            next[j] ^= gen[j];
            next[j + 1] ^= gfMul(gen[j], root);
        }
        gen = next;
        root = gfMul(root, 2);
    }

    var rem = [];
    for (i = 0; i < v.ec; i++) rem.push(0);
    for (i = 0; i < dataCw.length; i++) {
        var factor = dataCw[i] ^ rem[0];
        for (j = 0; j < v.ec - 1; j++) rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
        rem[v.ec - 1] = gfMul(gen[v.ec], factor);
    }
    var allBytes = dataCw.concat(rem);

    // 3. Матрица и служебные паттерны
    var size = v.size;
    var mod = [];
    var isFunc = [];
    var r, c;
    for (r = 0; r < size; r++) {
        mod[r] = [];
        isFunc[r] = [];
        for (c = 0; c < size; c++) { mod[r][c] = 0; isFunc[r][c] = 0; }
    }

    function setFunc(rr, cc, dark) {
        if (rr >= 0 && rr < size && cc >= 0 && cc < size) {
            mod[rr][cc] = dark ? 1 : 0;
            isFunc[rr][cc] = 1;
        }
    }

    // Поисковые узоры (3 угла) + разделители
    var finders = [[3, 3], [3, size - 4], [size - 4, 3]];
    var dr, dc;
    for (i = 0; i < 3; i++) {
        for (dr = -4; dr <= 4; dr++) {
            for (dc = -4; dc <= 4; dc++) {
                var dist = Math.max(Math.abs(dr), Math.abs(dc));
                setFunc(finders[i][0] + dr, finders[i][1] + dc, dist !== 2 && dist !== 4);
            }
        }
    }

    // Выравнивающий узор (V2..V4)
    if (v.align) {
        for (dr = -2; dr <= 2; dr++) {
            for (dc = -2; dc <= 2; dc++) {
                setFunc(v.align + dr, v.align + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
            }
        }
    }

    // Синхронизирующие линии
    for (i = 8; i < size - 8; i++) {
        setFunc(6, i, i % 2 === 0);
        setFunc(i, 6, i % 2 === 0);
    }

    // Форматная строка (EC L = 01, маска 0..7)
    function drawFormat(mask) {
        var d = (1 << 3) | mask;
        var f = d << 10;
        for (var fi = 14; fi >= 10; fi--) {
            if ((f >> fi) & 1) f ^= (0x537 << (fi - 10));
        }
        var fb = ((d << 10) | f) ^ 0x5412;

        for (var bi = 0; bi <= 5; bi++) setFunc(bi, 8, (fb >> bi) & 1);
        setFunc(7, 8, (fb >> 6) & 1);
        setFunc(8, 8, (fb >> 7) & 1);
        setFunc(8, 7, (fb >> 8) & 1);
        for (bi = 9; bi < 15; bi++) setFunc(8, 14 - bi, (fb >> bi) & 1);

        for (bi = 0; bi < 8; bi++) setFunc(8, size - 1 - bi, (fb >> bi) & 1);
        for (bi = 8; bi < 15; bi++) setFunc(size - 15 + bi, 8, (fb >> bi) & 1);
        setFunc(size - 8, 8, 1);
    }
    drawFormat(0); // резервируем служебные ячейки перед укладкой данных

    // 4. Зигзагообразная укладка данных
    var bitIdx = 0;
    var totalBits = allBytes.length * 8;
    var upward = true;
    for (c = size - 1; c >= 1; c -= 2) {
        if (c === 6) c = 5;
        for (var step = 0; step < size; step++) {
            r = upward ? (size - 1 - step) : step;
            for (var dx = 0; dx < 2; dx++) {
                var cc = c - dx;
                if (!isFunc[r][cc]) {
                    var bit = 0;
                    if (bitIdx < totalBits) {
                        bit = (allBytes[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
                        bitIdx++;
                    }
                    mod[r][cc] = bit;
                }
            }
        }
        upward = !upward;
    }

    // 5. Подбор оптимальной маски (0..7)
    function maskCond(m, rr, cc) {
        switch (m) {
            case 0: return (rr + cc) % 2 === 0;
            case 1: return rr % 2 === 0;
            case 2: return cc % 3 === 0;
            case 3: return (rr + cc) % 3 === 0;
            case 4: return (Math.floor(rr / 2) + Math.floor(cc / 3)) % 2 === 0;
            case 5: return ((rr * cc) % 2) + ((rr * cc) % 3) === 0;
            case 6: return (((rr * cc) % 2) + ((rr * cc) % 3)) % 2 === 0;
            default: return (((rr + cc) % 2) + ((rr * cc) % 3)) % 2 === 0;
        }
    }

    function toggleMask(m) {
        for (var rr = 0; rr < size; rr++) {
            for (var cc = 0; cc < size; cc++) {
                if (!isFunc[rr][cc] && maskCond(m, rr, cc)) mod[rr][cc] ^= 1;
            }
        }
    }

    function penalty() {
        var score = 0, dark = 0, rr, cc, run;
        for (rr = 0; rr < size; rr++) {
            run = 1;
            for (cc = 0; cc < size; cc++) {
                dark += mod[rr][cc];
                if (cc > 0) {
                    if (mod[rr][cc] === mod[rr][cc - 1]) run++;
                    else { if (run >= 5) score += run - 2; run = 1; }
                }
            }
            if (run >= 5) score += run - 2;
        }
        for (cc = 0; cc < size; cc++) {
            run = 1;
            for (rr = 1; rr < size; rr++) {
                if (mod[rr][cc] === mod[rr - 1][cc]) run++;
                else { if (run >= 5) score += run - 2; run = 1; }
            }
            if (run >= 5) score += run - 2;
        }
        for (rr = 0; rr < size - 1; rr++) {
            for (cc = 0; cc < size - 1; cc++) {
                var sum = mod[rr][cc] + mod[rr][cc + 1] + mod[rr + 1][cc] + mod[rr + 1][cc + 1];
                if (sum === 0 || sum === 4) score += 3;
            }
        }
        score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
        return score;
    }

    var bestMask = 0;
    var bestScore = 1e9;
    for (var m = 0; m < 8; m++) {
        toggleMask(m);
        drawFormat(m);
        var sc = penalty();
        if (sc < bestScore) { bestScore = sc; bestMask = m; }
        toggleMask(m);
    }
    toggleMask(bestMask);
    drawFormat(bestMask);

    // 6. Сборка в один <svg> с объединёнными горизонтальными отрезками
    var path = '';
    for (r = 0; r < size; r++) {
        c = 0;
        while (c < size) {
            if (mod[r][c]) {
                var start = c;
                while (c < size && mod[r][c]) c++;
                var w = c - start;
                path += 'M' + (start + 1) + ' ' + (r + 1) + 'h' + w + 'v1h-' + w + 'z';
            } else {
                c++;
            }
        }
    }

    var vb = size + 2;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + vb + ' ' + vb +
        '" shape-rendering="crispEdges"><path fill="#000" d="' + path + '"/></svg>';
}
