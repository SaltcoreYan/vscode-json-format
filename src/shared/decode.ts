// 处理字符串的 unicode 编码
const RE_DECODABLE_ESCAPE = /\\(?:u[0-9a-f]{4}|x[0-9a-f]{2}|[nrtbf])/i;
const RE_CONTROL_ESCAPE = /\\([nrtbf])/g;
const RE_SURROGATE_PAIR = /\\u(d[89ab][0-9a-f]{2})\\u(d[cdef][0-9a-f]{2})/gi;
const RE_UNICODE = /\\u([0-9a-f]{4})/gi;
const RE_HEX = /\\x([0-9a-f]{2})/gi;

const CONTROL_MAP: Record<string, string> = {
    n: '\n',
    r: '\r',
    t: '\t',
    b: '\b',
    f: '\f'
};

export function hasDecodableEscapes(input: string): boolean {
    return RE_DECODABLE_ESCAPE.test(input);
}

export function decodeUnicodeEscapes(input: string): string {
    if (!input || typeof input !== 'string') {
        return input;
    }

    // 多轮解码，处理多重转义；每轮合并同类替换以减少扫描次数
    let prev = '';
    let cur = input;
    for (let i = 0; i < 4 && cur !== prev; i++) {
        prev = cur;

        // 先还原常见控制字符。引号、斜杠和反斜杠可能是字符串的真实内容，不自动移除。
        cur = cur.replace(RE_CONTROL_ESCAPE, (_m, ch: string) => CONTROL_MAP[ch] ?? _m);

        // 代理对：\uD83D\uDE00
        cur = cur.replace(RE_SURROGATE_PAIR, (_m, hi, lo) => {
            const high = parseInt(hi, 16);
            const low = parseInt(lo, 16);
            const cp = (high - 0xD800) * 0x400 + (low - 0xDC00) + 0x10000;
            return String.fromCodePoint(cp);
        });

        // 普通 \uXXXX 与 \xHH
        cur = cur
            .replace(RE_UNICODE, (_m, g1) => String.fromCharCode(parseInt(g1, 16)))
            .replace(RE_HEX, (_m, g1) => String.fromCharCode(parseInt(g1, 16)));
    }
    return cur;
}

export function deepDecodeUnicode(value: any): any {
    if (typeof value === 'string') {
        return decodeUnicodeEscapes(value);
    }
    if (Array.isArray(value)) {
        return value.map(deepDecodeUnicode);
    }
    if (value && typeof value === 'object') {
        const out: any = {};
        for (const [key, item] of Object.entries(value)) {
            Object.defineProperty(out, key, {
                value: deepDecodeUnicode(item),
                enumerable: true,
                configurable: true,
                writable: true
            });
        }
        return out;
    }
    return value;
}
