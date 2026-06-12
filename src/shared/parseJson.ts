import { parse as jsoncParse, ParseError } from 'jsonc-parser';

// 定义解析结果的数据类型
export type ParseResult = { value: any | null; error?: Error; finalText?: string };
export type JsonFragmentRange = { start: number; end: number };
export type ParsedJsonFragment = JsonFragmentRange & { value: any; finalText: string };
export type JsonFragmentsParseResult = { value: ParsedJsonFragment[] | null; error?: Error; finalText?: string };
export type FlexibleParseOptions = { extractFragment?: boolean };

// 预编译正则，避免循环中重复创建
const RE_JSON_LIKE = /^[\{\[]/;
// 仅当整段为一对引号包裹，且内部引号都是转义形式时才视为“外层引号”
const RE_OUTER_QUOTED_SAFE = /^"(?:[^"\\]|\\.)*"$/;
const RE_BS = /\\\\/g;
const RE_QUOTE = /\\"/g;
const RE_N = /\\n/g;
const RE_R = /\\r/g;
const RE_T = /\\t/g;

export function tryParseFlexible(input: string, maxDepth = 6, options: FlexibleParseOptions = {}): ParseResult {
    let s = input;
    let lastErr: Error | undefined;

    // 去除{ } 前后的内容
    if (options.extractFragment !== false) {
        const fragment = findJsonFragmentRanges(s)[0];
        if (fragment) {
            s = s.slice(fragment.start, fragment.end);
        } else {
            const match = s.match(/{[\s\S]*}/);
            if (match) {
                s = match[0];
            }
        }
    }
    
    // 处理字符串之前，压缩多个反斜杠紧邻引号为 \"（避免后续外层引号判断被多反斜杠干扰）
    s = s.replace(/\\+\"/g, '\\"');

    for (let i = 0; i < maxDepth; i++) {
        s = s.trim();

        if (RE_JSON_LIKE.test(s)) {
            try {
                return { value: JSON.parse(s), finalText: s };
            } catch (e) {
                lastErr = e as Error;
                // 宽松：解析带有注释/尾逗号的 JSON（仅在成功时返回）
                try {
                    const errors: ParseError[] = [];
                    const v = jsoncParse(s, errors, { allowTrailingComma: true });
                    if (errors.length === 0) {
                        return { value: v, finalText: s };
                    }
                    // 若 JSONC 也失败，继续进入“外层引号/反转义”路径
                } catch (je) {
                    // 保留最后错误信息，进入后续反转义尝试
                    lastErr = (je as Error) || lastErr;
                }
            }
        }

        // 仅在安全匹配时才移除外层引号
        if (RE_OUTER_QUOTED_SAFE.test(s)) {
            s = s.slice(1, -1);
        }

        const replaced = s.replace(RE_BS, '\\')
                          .replace(RE_QUOTE, '"')
                          .replace(RE_N, '\n')
                          .replace(RE_R, '\r')
                          .replace(RE_T, '\t');

        if (replaced === s) break;
        s = replaced;
    }

    // 最后尝试一次：先 JSON，再 JSONC
    try {
        return { value: JSON.parse(s), finalText: s };
    } catch (e) {
        lastErr = e as Error;
        try {
            const errors: ParseError[] = [];
            const v = jsoncParse(s, errors, { allowTrailingComma: true });
            if (errors.length === 0) return { value: v, finalText: s };
            return { value: null, error: new Error('jsonc-parser errors: ' + JSON.stringify(errors.slice(0, 5))), finalText: s };
        } catch (je) {
            return { value: null, error: (je as Error) ?? lastErr, finalText: s };
        }
    }
}

export function tryParseJsonFragments(input: string, maxDepth = 6): JsonFragmentsParseResult {
    const ranges = findJsonFragmentRanges(input);
    const fragments: ParsedJsonFragment[] = [];

    for (const range of ranges) {
        const source = input.slice(range.start, range.end);
        const result = tryParseFlexible(source, maxDepth, { extractFragment: false });
        if (result.value !== null) {
            fragments.push({
                start: range.start,
                end: range.end,
                value: result.value,
                finalText: result.finalText ?? source
            });
        }
    }

    return fragments.length > 0
        ? { value: fragments, finalText: input }
        : { value: null, error: new Error('未找到可解析的 JSON 片段'), finalText: input };
}

function findJsonFragmentRanges(input: string): JsonFragmentRange[] {
    const ranges: JsonFragmentRange[] = [];
    const stack: string[] = [];
    let start = -1;
    let inString = false;
    let escaped = false;
    let inLineComment = false;
    let inBlockComment = false;

    const reset = () => {
        stack.length = 0;
        start = -1;
        inString = false;
        escaped = false;
        inLineComment = false;
        inBlockComment = false;
    };

    for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        const next = input[i + 1];

        if (stack.length === 0) {
            if (ch === '{' || ch === '[') {
                start = i;
                stack.push(ch === '{' ? '}' : ']');
            }
            continue;
        }

        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (ch === '\\') {
                escaped = true;
            } else if (ch === '"') {
                inString = false;
            }
            continue;
        }

        if (inLineComment) {
            if (ch === '\n' || ch === '\r') {
                inLineComment = false;
            }
            continue;
        }

        if (inBlockComment) {
            if (ch === '*' && next === '/') {
                inBlockComment = false;
                i++;
            }
            continue;
        }

        if (ch === '"') {
            inString = true;
            continue;
        }

        if (ch === '/' && next === '/') {
            inLineComment = true;
            i++;
            continue;
        }

        if (ch === '/' && next === '*') {
            inBlockComment = true;
            i++;
            continue;
        }

        if (ch === '{' || ch === '[') {
            stack.push(ch === '{' ? '}' : ']');
            continue;
        }

        if (ch === '}' || ch === ']') {
            if (stack[stack.length - 1] !== ch) {
                reset();
                continue;
            }

            stack.pop();
            if (stack.length === 0 && start >= 0) {
                ranges.push({ start, end: i + 1 });
                reset();
            }
        }
    }

    return ranges;
}
