import type { ExactIntegerToken } from './parseJson';

export function stringifyJson(
    value: any,
    indent: string | number,
    eol: string,
    exactIntegers: ExactIntegerToken[] = []
): string {
    const exactByPath = new Map(exactIntegers.map(token => [JSON.stringify(token.path), token.raw]));
    const indentUnit = typeof indent === 'number'
        ? ' '.repeat(Math.min(10, Math.max(0, indent)))
        : indent.slice(0, 10);

    // 复用同一 path 数组，避免深层递归时反复复制
    return stringifyValue(value, [], 0, indentUnit, eol, exactByPath);
}

function stringifyValue(
    value: any,
    path: Array<string | number>,
    depth: number,
    indent: string,
    eol: string,
    exactByPath: Map<string, string>
): string {
    const exact = exactByPath.get(JSON.stringify(path));
    if (exact !== undefined) {
        return exact;
    }
    if (value === null) {
        return 'null';
    }
    if (typeof value === 'string') {
        return JSON.stringify(value);
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) ? String(value) : 'null';
    }
    if (typeof value === 'boolean') {
        return String(value);
    }
    if (Array.isArray(value)) {
        if (value.length === 0) {
            return '[]';
        }
        const items: string[] = [];
        for (let index = 0; index < value.length; index++) {
            path.push(index);
            items.push(indent.repeat(depth + 1) + stringifyValue(value[index], path, depth + 1, indent, eol, exactByPath));
            path.pop();
        }
        return '[' + eol + items.join(',' + eol) + eol + indent.repeat(depth) + ']';
    }

    const keys = Object.keys(value);
    if (keys.length === 0) {
        return '{}';
    }
    const properties: string[] = [];
    for (const key of keys) {
        path.push(key);
        properties.push(
            indent.repeat(depth + 1)
            + JSON.stringify(key)
            + ': '
            + stringifyValue(value[key], path, depth + 1, indent, eol, exactByPath)
        );
        path.pop();
    }
    return '{' + eol + properties.join(',' + eol) + eol + indent.repeat(depth) + '}';
}
