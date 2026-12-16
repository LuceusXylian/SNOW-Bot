import { describe, expect, it } from "vitest";
import { parseScriptObject, parseScriptReturnValue } from "../components/scripting";

describe("script object values", () => {
	it("parses a string-valued object for local property updates", () => {
		expect(parseScriptObject('{"Serialnumber":"SN123","State":"In Use"}', "device")).toEqual({
			Serialnumber: "SN123",
			State: "In Use",
		});
	});

	it("allows an object or an array of objects as a script return value", () => {
		expect(parseScriptReturnValue('{"URL":"https://example.test"}', "device")).toEqual({
			URL: "https://example.test",
		});
		expect(parseScriptReturnValue('[{"URL":"https://example.test"}]', "devices")).toEqual([
			{ URL: "https://example.test" },
		]);
	});

	it("rejects malformed or unsupported return values", () => {
		expect(() => parseScriptObject("[]", "device")).toThrow("not an object");
		expect(() => parseScriptReturnValue('"text"', "value")).toThrow("must be an object or an array");
		expect(() => parseScriptReturnValue('[{"State":1}]', "devices")).toThrow("must be an object or an array");
		expect(() => parseScriptReturnValue("{", "value")).toThrow("invalid JSON");
	});
});
