import { parentPort } from 'worker_threads';
import { tryParseFlexible, tryParseJsonFragments } from './shared/parseJson';

type WorkerMessage =
    | string
    | { mode?: 'fragments' | 'single'; input: string; extractFragment?: boolean };

//  worker 里解析json
parentPort?.on('message', (message: WorkerMessage) => {
    const input = typeof message === 'string' ? message : message.input;
    try {
        let result;
        if (typeof message === 'string') {
            result = tryParseFlexible(input, 6);
        } else if (message.mode === 'fragments') {
            result = tryParseJsonFragments(input, 6);
        } else {
            result = tryParseFlexible(input, 6, { extractFragment: message.extractFragment });
        }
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
