import { parentPort } from 'worker_threads';
import { tryParseFlexible, tryParseJsonFragments } from './shared/parseJson';

//  worker 里解析json
parentPort?.on('message', (message: string | { mode: 'fragments'; input: string }) => {
    const input = typeof message === 'string' ? message : message.input;
    try {
        const result = typeof message === 'string'
            ? tryParseFlexible(input, 6)
            : tryParseJsonFragments(input, 6);
        if (result.value !== null) {
            parentPort!.postMessage({
                value: result.value,
                finalText: result.finalText ?? input,
                exactIntegers: 'exactIntegers' in result ? result.exactIntegers : undefined
            });
        } else {
            parentPort!.postMessage({
                error: result.error?.message || '解析失败',
                finalText: result.finalText ?? input
            });
        }
    } catch (err: any) {
        parentPort!.postMessage({
            error: err?.message || String(err),
            finalText: typeof input === 'string' ? input.slice(0, 2000) : ''
        });
    }
});
