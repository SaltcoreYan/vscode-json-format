import * as assert from 'assert';
import * as path from 'path';

// You can import and use all API from the 'vscode' module
// as well as import your extension to test it
import * as vscode from 'vscode';
import { deepDecodeUnicode, hasDecodableEscapes } from '../shared/decode';
import { parsePhpArray } from '../shared/phpArrayParser';
import { isCompleteJsonDocument, tryParseFlexible, tryParseJsonFragments } from '../shared/parseJson';
import { stringifyJson } from '../shared/stringifyJson';
import { parseWithWorker } from '../extension';

suite('Extension Test Suite', () => {
	vscode.window.showInformationMessage('Start all tests.');

	test('解析日志中的两个 JSON 对象片段并保留位置', () => {
		const input = 'before {"a":1} middle {"b":2} after';

		const result = tryParseJsonFragments(input);

		assert.ok(result.value);
		assert.strictEqual(result.value.length, 2);
		assert.deepStrictEqual(result.value.map(item => item.value), [{ a: 1 }, { b: 2 }]);
		assert.strictEqual(input.slice(result.value[0].start, result.value[0].end), '{"a":1}');
		assert.strictEqual(input.slice(result.value[1].start, result.value[1].end), '{"b":2}');
	});

	test('嵌套对象只识别外层对象', () => {
		const input = 'log {"a":{"b":2},"c":3} end';

		const result = tryParseJsonFragments(input);

		assert.ok(result.value);
		assert.strictEqual(result.value.length, 1);
		assert.deepStrictEqual(result.value[0].value, { a: { b: 2 }, c: 3 });
		assert.strictEqual(input.slice(result.value[0].start, result.value[0].end), '{"a":{"b":2},"c":3}');
	});

	test('字符串中的括号不会被识别为片段边界', () => {
		const input = 'log {"text":"{not json} [still text]","ok":true} end {"next":1}';

		const result = tryParseJsonFragments(input);

		assert.ok(result.value);
		assert.strictEqual(result.value.length, 2);
		assert.deepStrictEqual(result.value.map(item => item.value), [
			{ text: '{not json} [still text]', ok: true },
			{ next: 1 }
		]);
	});

	test('JSONC 注释中的括号不会影响片段扫描', () => {
		const input = 'log {"a":1,// comment }\n"b":2} end {"c":3/* ] */}';

		const result = tryParseJsonFragments(input);

		assert.ok(result.value);
		assert.strictEqual(result.value.length, 2);
		assert.deepStrictEqual(result.value.map(item => item.value), [{ a: 1, b: 2 }, { c: 3 }]);
	});

	test('解析多个数组片段', () => {
		const input = 'before [1,{"a":2}] middle [3,4] after';

		const result = tryParseJsonFragments(input);

		assert.ok(result.value);
		assert.strictEqual(result.value.length, 2);
		assert.deepStrictEqual(result.value.map(item => item.value), [[1, { a: 2 }], [3, 4]]);
	});

	test('已知 JSON 片段解析时不再截取外层文本', () => {
		const result = tryParseFlexible('prefix {"a":1} suffix', 6, { extractFragment: false });

		assert.strictEqual(result.value, null);
	});

	test('识别整段完整 JSON 文档并排除带杂质文本', () => {
		assert.strictEqual(isCompleteJsonDocument('{"a":1}'), true);
		assert.strictEqual(isCompleteJsonDocument('[1, 2, /* c */ 3]'), true);
		assert.strictEqual(isCompleteJsonDocument('prefix {"a":1}'), false);
		assert.strictEqual(isCompleteJsonDocument('{"a":1} trailing'), false);
		assert.strictEqual(isCompleteJsonDocument(JSON.stringify('{"a":1}')), false);
		// 廉价信封判断可能对相邻多文档误判为 true；调用方关闭片段截取后应解析失败并回退
		assert.strictEqual(isCompleteJsonDocument('{"a":1}{"b":2}'), true);
		assert.strictEqual(tryParseFlexible('{"a":1}{"b":2}', 6, { extractFragment: false }).value, null);
	});

	test('无超长整数时不生成 exactIntegers 元数据', () => {
		const result = tryParseFlexible('{"a":1,"b":9007199254740991}');

		assert.ok(result.value);
		assert.deepStrictEqual(result.exactIntegers, []);
	});

	test('检测原文是否包含需要递归还原的转义内容', () => {
		assert.strictEqual(hasDecodableEscapes('{"name":"中文"}'), false);
		assert.strictEqual(hasDecodableEscapes('{"name":"\\\\u4e2d"}'), true);
		assert.strictEqual(hasDecodableEscapes('{"line":"\\\\n"}'), true);
	});

	test('PHP array 解析保留 NULL 和紧凑 array 写法兼容', () => {
		const input = "array('id'=>1,'name'=>NULL,'items'=>array('first'=>(object) array ('ok'=>true)))";

		const result = parsePhpArray(input);

		assert.deepStrictEqual(result, {
			id: 1,
			name: null,
			items: {
				first: {
					ok: true
				}
			}
		});
	});

	test('格式化时原样保留超出安全范围的正负整数', () => {
		const input = '{"max":9007199254740991,"positive":9007199254740993,"negative":-9007199254740993}';
		const result = tryParseFlexible(input);

		assert.ok(result.value);
		assert.deepStrictEqual(result.exactIntegers, [
			{ path: ['positive'], raw: '9007199254740993' },
			{ path: ['negative'], raw: '-9007199254740993' }
		]);
		const formatted = stringifyJson(result.value, 2, '\n', result.exactIntegers);
		assert.ok(formatted.includes('"max": 9007199254740991'));
		assert.ok(formatted.includes('"positive": 9007199254740993'));
		assert.ok(formatted.includes('"negative": -9007199254740993'));
	});

	test('JSONC、多片段和嵌套数组保留超大整数', () => {
		const input = 'log {"items":[9007199254740993,],// 保留\n} next {"id":-9007199254740993}';
		const result = tryParseJsonFragments(input);

		assert.ok(result.value);
		assert.strictEqual(result.value.length, 2);
		assert.deepStrictEqual(result.value[0].exactIntegers, [{ path: ['items', 0], raw: '9007199254740993' }]);
		assert.deepStrictEqual(result.value[1].exactIntegers, [{ path: ['id'], raw: '-9007199254740993' }]);
	});

	test('重复键只保留最后一个值对应的整数元数据', () => {
		const result = tryParseFlexible('{"id":9007199254740993,"id":1,"nested":9007199254740993,"nested":{"ok":true}}');

		assert.deepStrictEqual(result.value, { id: 1, nested: { ok: true } });
		assert.deepStrictEqual(result.exactIntegers, []);
	});

	test('合法 JSON 字符串中的反斜杠和引号不会丢失', () => {
		const expected = { x: '\\"' };
		const input = JSON.stringify(expected);
		const result = tryParseFlexible(input);

		assert.deepStrictEqual(result.value, expected);
	});

	test('继续兼容外层字符串、多层转义和未包裹转义 JSON', () => {
		const json = '{"a":1}';
		assert.deepStrictEqual(tryParseFlexible(JSON.stringify(json)).value, { a: 1 });
		assert.deepStrictEqual(tryParseFlexible(JSON.stringify(JSON.stringify(json))).value, { a: 1 });
		assert.deepStrictEqual(tryParseFlexible('{\\"a\\":1}').value, { a: 1 });
	});

	test('PHP 字符串关键字、大小写、指数数字和特殊键保持正确', () => {
		const input = "ARRAY('text'=>'NULL array(','number'=>1e3,'nested'=>(object) array('ok'=>TRUE),'__proto__'=>'safe')";
		const result = parsePhpArray(input);

		assert.strictEqual(result.text, 'NULL array(');
		assert.strictEqual(result.number, 1000);
		assert.deepStrictEqual(result.nested, { ok: true });
		assert.strictEqual(Object.prototype.hasOwnProperty.call(result, '__proto__'), true);
		assert.strictEqual(result.__proto__, 'safe');
	});

	test('Unicode 递归解码保留 __proto__ 自有属性', () => {
		const input = JSON.parse('{"__proto__":"\\\\u4e2d\\\\u6587"}');
		const result = deepDecodeUnicode(input);

		assert.strictEqual(Object.prototype.hasOwnProperty.call(result, '__proto__'), true);
		assert.strictEqual(result.__proto__, '中文');
	});

	test('worker 返回超大整数元数据', async () => {
		const input = '{"padding":"' + 'x'.repeat(70 * 1024) + '","id":9007199254740993}';
		const result = await parseWithWorker(input, undefined, 'single');

		assert.ok(result.value);
		assert.deepStrictEqual(result.exactIntegers, [{ path: ['id'], raw: '9007199254740993' }]);
	});

	test('worker 支持预先取消和可控超时', async () => {
		const cancellation = new vscode.CancellationTokenSource();
		cancellation.cancel();
		const cancelled = await parseWithWorker('{"a":1}', cancellation.token, 'single');
		assert.strictEqual(cancelled.value, null);
		assert.strictEqual(cancelled.error?.message, '已取消');

		const timedOut = await parseWithWorker('{"a":1}', undefined, 'single', { timeoutMs: 0 });
		assert.strictEqual(timedOut.value, null);
		assert.strictEqual(timedOut.error?.message, '解析超时');
	});

	test('worker 提前退出时立即返回错误', async () => {
		const workerPath = path.join(__dirname, 'fixtures', 'exitWorker.js');
		const result = await parseWithWorker('{"a":1}', undefined, 'single', { workerPath });

		assert.strictEqual(result.value, null);
		assert.match(result.error?.message ?? '', /提前退出/);
	});

	test('命令会原地格式化日志中的多个 JSON 片段', async () => {
		const input = '2026-06-12 11:50:34 | 发送模板消息3454653 | \n{"touser":"u","data":{"thing3":{"value":"竹建波123"}}}\n | \n{"errcode":0,"errmsg":"ok","msgid":4557429452950913000}\n | 127.0.0.1';
		const expected = '2026-06-12 11:50:34 | 发送模板消息3454653 | \n{\n    "touser": "u",\n    "data": {\n        "thing3": {\n            "value": "竹建波123"\n        }\n    }\n}\n | \n{\n    "errcode": 0,\n    "errmsg": "ok",\n    "msgid": 4557429452950913000\n}\n | 127.0.0.1';
		const doc = await vscode.workspace.openTextDocument({ content: input, language: 'plaintext' });
		const editor = await vscode.window.showTextDocument(doc);
		editor.options = { insertSpaces: true, tabSize: 4 };

		await vscode.commands.executeCommand('json-format.jsonFormat');

		assert.strictEqual(doc.getText(), expected);
	});

	test('命令会把同一行日志中的多个 JSON 片段换到独立行', async () => {
		const input = 'prefix | {"a":1} | {"b":2} | suffix';
		const doc = await vscode.workspace.openTextDocument({ content: input, language: 'plaintext' });
		const editor = await vscode.window.showTextDocument(doc);
		editor.options = { insertSpaces: true, tabSize: 4 };
		const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
		const expected = ['prefix | ', '{', '    "a": 1', '}', ' | ', '{', '    "b": 2', '}', ' | suffix'].join(eol);

		await vscode.commands.executeCommand('json-format.jsonFormat');

		assert.strictEqual(doc.getText(), expected);
	});

	test('命令会保留单个 JSON 片段前后的字符串', async () => {
		const input = 'prefix {"a":1} suffix';
		const doc = await vscode.workspace.openTextDocument({ content: input, language: 'plaintext' });
		const editor = await vscode.window.showTextDocument(doc);
		editor.options = { insertSpaces: true, tabSize: 4 };
		const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
		const expected = ['prefix ', '{', '    "a": 1', '}', ' suffix'].join(eol);

		await vscode.commands.executeCommand('json-format.jsonFormat');

		assert.strictEqual(doc.getText(), expected);
	});

	test('命令对外层字符串包裹的 JSON 仍输出解包后的 JSON', async () => {
		const input = JSON.stringify('{"a":1}');
		const doc = await vscode.workspace.openTextDocument({ content: input, language: 'plaintext' });
		const editor = await vscode.window.showTextDocument(doc);
		editor.options = { insertSpaces: true, tabSize: 4 };
		const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
		const expected = ['{', '    "a": 1', '}'].join(eol);

		await vscode.commands.executeCommand('json-format.jsonFormat');

		assert.strictEqual(doc.getText(), expected);
	});

	test('命令格式化后保留超大整数和合法转义字符串', async () => {
		const escapedValue = '\\"';
		const input = '{"id":9007199254740993,"text":' + JSON.stringify(escapedValue) + '}';
		const doc = await vscode.workspace.openTextDocument({ content: input, language: 'plaintext' });
		const editor = await vscode.window.showTextDocument(doc);
		editor.options = { insertSpaces: true, tabSize: 4 };

		await vscode.commands.executeCommand('json-format.jsonFormat');

		assert.ok(doc.getText().includes('"id": 9007199254740993'));
		assert.strictEqual(JSON.parse(doc.getText()).text, escapedValue);
	});

	test('小数 MB 配置会按实际字节限制输入', async () => {
		const config = vscode.workspace.getConfiguration('json-format');
		const previous = config.inspect<number>('maxInputSizeMB')?.globalValue;
		await config.update('maxInputSizeMB', 0.0001, vscode.ConfigurationTarget.Global);

		try {
			const input = '{"text":"' + 'x'.repeat(256) + '"}';
			const doc = await vscode.workspace.openTextDocument({ content: input, language: 'plaintext' });
			await vscode.window.showTextDocument(doc);

			await vscode.commands.executeCommand('json-format.jsonFormat');

			assert.strictEqual(doc.getText(), input);
		} finally {
			await config.update('maxInputSizeMB', previous, vscode.ConfigurationTarget.Global);
		}
	});
});
