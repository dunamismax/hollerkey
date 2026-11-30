import { describe, expect, it } from 'vitest';
import {
	bool,
	int,
	Invalid,
	literal,
	nullable,
	object,
	oneOf,
	optional,
	parse,
	parseJson,
	str,
	strictJson,
	tagged
} from './validate.ts';

function problems(run: () => unknown): string {
	try {
		run();
	} catch (error) {
		if (error instanceof Invalid) return error.message;
		throw error;
	}
	return '';
}

const Thing = object({
	name: str({ maxLength: 4 }),
	count: optional(int({ ge: 1, le: 9 }), 1),
	on: optional(bool(), false),
	kind: optional(nullable(oneOf(['a', 'b'])), null)
});

describe('object', () => {
	it('fills defaults and keeps what was sent', () => {
		expect(parse(Thing, { name: 'abcd' })).toEqual({
			name: 'abcd',
			count: 1,
			on: false,
			kind: null
		});
		expect(parse(Thing, { name: 'é', count: 9, on: true, kind: 'b' })).toEqual({
			name: 'é',
			count: 9,
			on: true,
			kind: 'b'
		});
	});

	it('says where each problem is', () => {
		expect(problems(() => parse(Thing, {}))).toBe('name: is required');
		expect(problems(() => parse(Thing, { name: 'abcde' }))).toBe(
			'name: must have at most 4 characters'
		);
		expect(problems(() => parse(Thing, { name: 7, count: 0, on: 'yes', kind: 'c' }))).toBe(
			'name: must be a string; count: must be at least 1; on: must be true or false; kind: must be "a" or "b"'
		);
		expect(problems(() => parse(Thing, { name: 'a', count: 10 }))).toBe('count: must be at most 9');
		expect(problems(() => parse(Thing, { name: 'a', count: '2' }))).toBe(
			'count: must be a whole number'
		);
		for (const value of [null, [], 'text', 7]) {
			expect(problems(() => parse(Thing, value))).toBe('body: must be an object');
		}
	});

	it('refuses fields it does not know', () => {
		expect(problems(() => parse(Thing, { name: 'a', admin: true }))).toBe('admin: is not a field');
		expect(problems(() => parse(Thing, { name: 'a', ['x'.repeat(500)]: 1 }))).toBe(
			`${'x'.repeat(40)}: is not a field`
		);
		// An inherited name is not a field either.
		expect(problems(() => parse(Thing, JSON.parse('{"name":"a","__proto__":{"count":2}}')))).toBe(
			'__proto__: is not a field'
		);
	});
});

describe('parseJson', () => {
	it('refuses text that is not JSON', () => {
		expect(problems(() => parseJson(Thing, '{'))).toBe('body: must be JSON');
		expect(problems(() => parseJson(Thing, ''))).toBe('body: must be JSON');
	});

	it('takes whole numbers only as they are written', () => {
		expect(parseJson(Thing, '{"name":"a","count":2}').count).toBe(2);
		expect(problems(() => parseJson(Thing, '{"name":"a","count":2.0}'))).toBe(
			'count: must be a whole number'
		);
		expect(problems(() => parseJson(Thing, '{"name":"a","count":2e0}'))).toBe(
			'count: must be a whole number'
		);
		expect(strictJson('[1, 1.5, 1.0, "1.0"]')).toEqual([1, 1.5, Number.NaN, '1.0']);
	});
});

describe('literal and tagged', () => {
	const Message = tagged({
		hello: object({ type: literal('hello'), protocol: literal(1) }),
		bye: object({ type: literal('bye') })
	});

	it('tell messages apart by their type', () => {
		expect(parse(Message, { type: 'hello', protocol: 1 })).toEqual({ type: 'hello', protocol: 1 });
		expect(parse(Message, { type: 'bye' })).toEqual({ type: 'bye' });
		expect(problems(() => parse(Message, { type: 'hello', protocol: 2 }))).toBe(
			'protocol: must be 1'
		);
		expect(problems(() => parse(Message, { type: 'other' }))).toBe('type: is not a known type');
		expect(problems(() => parse(Message, { type: 'toString' }))).toBe('type: is not a known type');
		expect(problems(() => parse(Message, { protocol: 1 }))).toBe(
			'body: must be an object with a type'
		);
		expect(problems(() => parse(Message, 'hello'))).toBe('body: must be an object with a type');
	});
});
