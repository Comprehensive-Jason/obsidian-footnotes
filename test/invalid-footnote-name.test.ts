import { describe, expect, it } from "vitest";

import {
    footnoteNameProblem,
    InvalidNameCharacters,
    isValidFootnoteName,
} from "../src/parsing/footnote-grammar";

// Regression (reported 2026-07-14): footnote names containing spaces are a
// common authoring mistake that Obsidian won't render. Instead of silently
// creating a broken definition for them, the plugin warns the user.

describe("isValidFootnoteName", () => {
    it("accepts alphanumeric names", () => {
        expect(isValidFootnoteName("note")).toBe(true);
        expect(isValidFootnoteName("12")).toBe(true);
    });

    it("accepts dashes and underscores", () => {
        expect(isValidFootnoteName("my-note")).toBe(true);
        expect(isValidFootnoteName("my_note")).toBe(true);
    });

    it("rejects names containing spaces", () => {
        expect(isValidFootnoteName("my note")).toBe(false);
    });

    it("rejects other whitespace too", () => {
        expect(isValidFootnoteName("a\tb")).toBe(false);
    });

    it("rejects names containing backticks (disallowed, Jason 2026-08-10)", () => {
        // backticked names don't render properly in Obsidian
        expect(isValidFootnoteName("x`c`y")).toBe(false);
        expect(isValidFootnoteName("`1`")).toBe(false);
    });

    it("rejects an empty name", () => {
        expect(isValidFootnoteName("")).toBe(false);
    });

    it('still accepts "#" - such footnotes RENDER, so the scanner and the linter keep treating them as footnotes', () => {
        expect(isValidFootnoteName("#x")).toBe(true);
        expect(isValidFootnoteName("a#b")).toBe(true);
    });
});

describe("footnoteNameProblem (the creation and rename rule, 2026-09-05)", () => {
    it("spaces, backticks, brackets, and \"#\" all share the one invalid-character message", () => {
        expect(footnoteNameProblem("a[b")).toBe(InvalidNameCharacters);
        expect(footnoteNameProblem("a b")).toBe(InvalidNameCharacters);
        expect(footnoteNameProblem("a`b")).toBe(InvalidNameCharacters);
        expect(footnoteNameProblem("#x")).toBe(InvalidNameCharacters);
        expect(footnoteNameProblem("a#b")).toBe(InvalidNameCharacters);
    });

    it('the message names all four (Jason: one rule, one toast, 2026-09-05)', () => {
        expect(InvalidNameCharacters).toBe('Footnote names can\'t contain spaces, backticks, brackets, or "#".');
    });

    it("an ordinary name has no problem", () => {
        expect(footnoteNameProblem("note")).toBeNull();
        expect(footnoteNameProblem("arXiv:1234.5678")).toBeNull();
        expect(footnoteNameProblem("2.7")).toBeNull();
    });
});

// REVERSED same day: Jason verified live that dollar signs inside
// footnote references render correctly as footnotes, so they are VALID
// (the scanner keeps in-reference dollars out of math pairing)
describe("dollar signs in footnote names", () => {
    it("accepts names containing a dollar sign", () => {
        expect(isValidFootnoteName("a$1")).toBe(true);
        expect(isValidFootnoteName("cost$")).toBe(true);
    });
});
