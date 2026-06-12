import * as assert from 'assert';

// You can import and use all API from the 'vscode' module
// as well as import your extension to test it
import * as vscode from 'vscode';
import { hasDecodableEscapes } from '../shared/decode';
import { parsePhpArray } from '../shared/phpArrayParser';
import { tryParseFlexible, tryParseJsonFragments } from '../shared/parseJson';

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

	test('命令对单个 JSON 片段保持提取格式化行为', async () => {
		const input = 'prefix {"a":1} suffix';
		const doc = await vscode.workspace.openTextDocument({ content: input, language: 'plaintext' });
		const editor = await vscode.window.showTextDocument(doc);
		editor.options = { insertSpaces: true, tabSize: 4 };
		const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
		const expected = ['{', '    "a": 1', '}'].join(eol);

		await vscode.commands.executeCommand('json-format.jsonFormat');

		assert.strictEqual(doc.getText(), expected);
	});
});
