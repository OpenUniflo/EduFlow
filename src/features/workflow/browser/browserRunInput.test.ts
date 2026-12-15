import { describe, expect, it } from "vitest";
import { containsBrowserRunSecret,browserRunInput } from "./browserRunInput";

describe("browser run input", () => {
  it("preserves the recorded question and JSON pointer keys but omits credentials and tainted lists", () => {
    expect(browserRunInput({
      question: "香港明天天气", "a/b~c": false, zero: 0, empty: {}, options: [],
      apiKey: "test-secret", list: [{ name: "safe" }, { headers: {} }],
      receipt: "contains fixture-credential", token: "remove",
    }, ["fixture-credential"])).toEqual({
      available: true, complete: false,
      fields: [
        { pointer: "/question", value: "香港明天天气" }, { pointer: "/a~1b~0c", value: false },
        { pointer: "/zero", value: 0 }, { pointer: "/empty", value: {} }, { pointer: "/options", value: [] },
      ],
      removedFields: [
        { pointer: "/apiKey", reason: "sensitive" }, { pointer: "/list", reason: "redacted" },
        { pointer: "/receipt", reason: "redacted" }, { pointer: "/token", reason: "sensitive" },
      ],
    });
  });
  it("distinguishes an absent old input from explicit null", () => {
    expect(browserRunInput(undefined).available).toBe(false);
    expect(browserRunInput(null)).toMatchObject({ available: true, complete: true, fields: [{ pointer: "", value: null }] });
  });
});


it("separates ordinary prose from embedded Basic credentials",()=>{
  expect(containsBrowserRunSecret("You can configure basic options such as indexing.")).toBe(false);
  for(const text of ["Authorization: Basic sample", "request Basic "+btoa("test:secret"), "Basic ZTph","Bearer abc","API_KEY=private"])
    expect(containsBrowserRunSecret(text)).toBe(true);
});
