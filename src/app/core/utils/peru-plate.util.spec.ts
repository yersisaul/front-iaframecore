import { describe, it, expect } from 'vitest';
import {
  cleanPeruvianPlate,
  computePeruvianPlateEdit,
  formatPeruvianPlate,
  isValidPeruvianPlate
} from './peru-plate.util';

describe('peru-plate.util', () => {
  it('cleans non-alphanumeric chars, uppercases, and limits to 7 alphanumeric chars', () => {
    expect(cleanPeruvianPlate('ab-123')).toBe('AB123');
    expect(cleanPeruvianPlate('a1b-2345 xyz')).toBe('A1B2345');
    expect(cleanPeruvianPlate('@@@')).toBe('');
  });

  it('formats <= 2 characters without hyphen', () => {
    expect(formatPeruvianPlate('')).toBe('');
    expect(formatPeruvianPlate('a')).toBe('A');
    expect(formatPeruvianPlate('ab')).toBe('AB');
  });

  it('formats 3..6 chars with hyphen after 2nd char when 3rd char is a digit', () => {
    expect(formatPeruvianPlate('ab1')).toBe('AB-1');
    expect(formatPeruvianPlate('ab1234')).toBe('AB-1234');
    expect(formatPeruvianPlate('a12345')).toBe('A1-2345');
  });

  it('formats 3..6 chars with hyphen after 3rd char when 3rd char is a letter', () => {
    expect(formatPeruvianPlate('abc')).toBe('ABC-');
    expect(formatPeruvianPlate('abc123')).toBe('ABC-123');
    expect(formatPeruvianPlate('a1b234')).toBe('A1B-234');
  });

  it('formats 7 chars always with hyphen after 3rd char (XXX-XXXX)', () => {
    expect(formatPeruvianPlate('abc1234')).toBe('ABC-1234');
    expect(formatPeruvianPlate('ab12345')).toBe('AB1-2345');
    expect(formatPeruvianPlate('a123456')).toBe('A12-3456');
  });

  it('validates 6 or 7 alphanumeric characters', () => {
    expect(isValidPeruvianPlate('')).toBe(false);
    expect(isValidPeruvianPlate('AB-12')).toBe(false);
    expect(isValidPeruvianPlate('ABC-123')).toBe(true);
    expect(isValidPeruvianPlate('AB-1234')).toBe(true);
    expect(isValidPeruvianPlate('ABC-1234')).toBe(true);
    expect(isValidPeruvianPlate('AB1-2345')).toBe(true);
    expect(isValidPeruvianPlate('ABC-12345')).toBe(false);
  });

  it('keeps cursor position on middle edits and avoids getting stuck on hyphen with deleteContentBackward', () => {
    // Typing 3rd letter moves caret right after the generated hyphen
    expect(computePeruvianPlateEdit('abc', 3)).toEqual({
      clean: 'ABC',
      formatted: 'ABC-',
      nextCaret: 4
    });

    // Editing in middle preserves caret position
    expect(computePeruvianPlateEdit('AxBC-12', 2)).toEqual({
      clean: 'AXBC12',
      formatted: 'AXB-C12',
      nextCaret: 2
    });

    // Virtual-keyboard Backspace removing trailing hyphen in 'ABC-' deletes 'C'
    expect(
      computePeruvianPlateEdit('ABC', 3, {
        previousFormatted: 'ABC-',
        inputType: 'deleteContentBackward'
      })
    ).toEqual({
      clean: 'AB',
      formatted: 'AB',
      nextCaret: 2
    });
  });
});
