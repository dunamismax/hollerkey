/**
 * Runtime validation of what clients send (P0.3). Every HTTP body and socket
 * message is untrusted (AGENTS.md, section 11): unknown fields are refused,
 * numbers must be whole JSON numbers, and each problem is reported with where
 * it is, such as `callsign: must be a string`. The schemas themselves are in
 * `protocol.ts`.
 */

export interface Issue {
	/** Where the problem is: field names from the top. */
	loc: string[];
	msg: string;
}

export class Invalid extends Error {
	override name = 'Invalid';
	readonly issues: Issue[];

	constructor(issues: Issue[]) {
		super(issues.map(describe).join('; '));
		this.issues = issues;
	}
}

/** An issue as a reader sees it: `callsign: must be a string`. */
export function describe(issue: Issue): string {
	return `${issue.loc.join('.') || 'body'}: ${issue.msg}`;
}

const FAILED: unique symbol = Symbol('invalid');
type Failed = typeof FAILED;

/** Checks one value, adding any issues, and returns the value or {@link FAILED}. */
export type Schema<T> = (value: unknown, loc: string[], issues: Issue[]) => T | Failed;

export type Infer<S> = S extends Schema<infer T> ? T : never;

function fail(issues: Issue[], loc: string[], msg: string): Failed {
	issues.push({ loc, msg });
	return FAILED;
}

/** Validate `value` against `schema`, or throw {@link Invalid}. */
export function parse<T>(schema: Schema<T>, value: unknown): T {
	const issues: Issue[] = [];
	const result = schema(value, [], issues);
	if (result === FAILED || issues.length) throw new Invalid(issues);
	return result;
}

/** Parse JSON text and validate it, or throw {@link Invalid}. */
export function parseJson<T>(schema: Schema<T>, text: string): T {
	let value: unknown;
	try {
		value = strictJson(text);
	} catch {
		throw new Invalid([{ loc: [], msg: 'must be JSON' }]);
	}
	return parse(schema, value);
}

export interface IntOptions {
	ge?: number;
	le?: number;
}

/** A whole JSON number, never a string, a boolean or `6.0`. */
export function int({ ge, le }: IntOptions = {}): Schema<number> {
	return (value, loc, issues) => {
		// `strictJson` turns `6.0` into NaN, which fails here.
		if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
			return fail(issues, loc, 'must be a whole number');
		}
		if (ge !== undefined && value < ge) return fail(issues, loc, `must be at least ${ge}`);
		if (le !== undefined && value > le) return fail(issues, loc, `must be at most ${le}`);
		return value;
	};
}

export interface StrOptions {
	/** The most characters (code points) the string may have. */
	maxLength?: number;
}

export function str({ maxLength }: StrOptions = {}): Schema<string> {
	return (value, loc, issues) => {
		if (typeof value !== 'string') return fail(issues, loc, 'must be a string');
		if (maxLength !== undefined && [...value].length > maxLength) {
			return fail(issues, loc, `must have at most ${maxLength} characters`);
		}
		return value;
	};
}

/** `true` or `false`, and nothing that only looks like one. */
export function bool(): Schema<boolean> {
	return (value, loc, issues) =>
		typeof value === 'boolean' ? value : fail(issues, loc, 'must be true or false');
}

function quoted(values: readonly (string | number)[]): string {
	const items = values.map((v) => (typeof v === 'string' ? `"${v}"` : String(v)));
	return items.length > 1
		? `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`
		: items[0];
}

/** One of a string union's values. */
export function oneOf<const T extends string>(values: readonly T[]): Schema<T> {
	const allowed = new Set<string>(values);
	return (value, loc, issues) =>
		typeof value === 'string' && allowed.has(value)
			? (value as T)
			: fail(issues, loc, `must be ${quoted(values)}`);
}

/** Exactly this value. */
export function literal<const T extends string | number>(expected: T): Schema<T> {
	return (value, loc, issues) =>
		value === expected ? (value as T) : fail(issues, loc, `must be ${quoted([expected])}`);
}

export function nullable<T>(schema: Schema<T>): Schema<T | null> {
	return (value, loc, issues) => (value === null ? null : schema(value, loc, issues));
}

/** A field with a default: used when the field is missing. */
export interface Optional<T> {
	schema: Schema<T>;
	default: T;
}

export function optional<T>(schema: Schema<T>, fallback: T): Optional<T> {
	return { schema, default: fallback };
}

type Field = Schema<unknown> | Optional<unknown>;
type Shape = Record<string, Field>;
type ObjectOf<S extends Shape> = {
	[K in keyof S]: S[K] extends Optional<infer T> ? T : S[K] extends Schema<infer T> ? T : never;
};

/** An object whose every field is checked, in order, and whose unknown fields are refused. */
export function object<S extends Shape>(shape: S): Schema<ObjectOf<S>> {
	const names = Object.keys(shape);
	return (value, loc, issues) => {
		if (typeof value !== 'object' || value === null || Array.isArray(value)) {
			return fail(issues, loc, 'must be an object');
		}
		const input = value as Record<string, unknown>;
		const out: Record<string, unknown> = {};
		let ok = true;
		for (const name of names) {
			const field = shape[name];
			const where = [...loc, name];
			if (!Object.hasOwn(input, name)) {
				if (typeof field === 'function') {
					fail(issues, where, 'is required');
					ok = false;
				} else {
					out[name] = field.default;
				}
				continue;
			}
			const schema = typeof field === 'function' ? field : field.schema;
			const result = schema(input[name], where, issues);
			if (result === FAILED) ok = false;
			else out[name] = result;
		}
		for (const name of Object.keys(input)) {
			if (!Object.hasOwn(shape, name)) {
				// The name is the client's own text: say where without repeating it at length.
				fail(issues, [...loc, name.slice(0, 40)], 'is not a field');
				ok = false;
			}
		}
		return ok ? (out as ObjectOf<S>) : FAILED;
	};
}

/** A union told apart by its `type` field. */
export function tagged<M extends Record<string, Schema<unknown>>>(
	members: M
): Schema<{ [K in keyof M]: Infer<M[K]> }[keyof M]> {
	return (value, loc, issues) => {
		const tag =
			typeof value === 'object' && value !== null && !Array.isArray(value)
				? (value as Record<string, unknown>).type
				: undefined;
		if (typeof tag !== 'string') return fail(issues, loc, 'must be an object with a type');
		if (!Object.hasOwn(members, tag)) return fail(issues, [...loc, 'type'], 'is not a known type');
		return members[tag](value, loc, issues) as never;
	};
}

/**
 * JSON.parse, except that whole numbers written as floats (`6.0`, `1e2`)
 * become `NaN`, so no {@link int} or {@link literal} check accepts them: a
 * protocol version is `1`, never `1.0`. Every other value is unchanged.
 */
export function strictJson(text: string): unknown {
	return JSON.parse(text, (_key, value: unknown, context?: { source?: string }) =>
		typeof value === 'number' && Number.isInteger(value) && /[.eE]/.test(context?.source ?? '')
			? Number.NaN
			: value
	);
}
