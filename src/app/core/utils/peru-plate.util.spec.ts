import { describe, it, expect } from 'vitest';
import {
  cleanPeruvianPlate,
  computePeruvianPlateEdit,
  displayPeruvianPlate,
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

  it('formats motorcycle plates with hyphen after the 4th digit, without moving it while typing', () => {
    expect(['1', '12', '123', '1234', '12345', '12345a'].map(formatPeruvianPlate)).toEqual([
      '1', '12', '123', '1234-', '1234-5', '1234-5A'
    ]);
    expect(formatPeruvianPlate('1234ab')).toBe('1234-AB');
  });

  it('formats 3..6 chars starting with a letter with hyphen after 3rd char, digit or letter', () => {
    expect(formatPeruvianPlate('ab1')).toBe('AB1-');
    expect(formatPeruvianPlate('ab1234')).toBe('AB1-234');
    expect(formatPeruvianPlate('c60667')).toBe('C60-667');
    expect(formatPeruvianPlate('abc')).toBe('ABC-');
    expect(formatPeruvianPlate('abc123')).toBe('ABC-123');
    expect(formatPeruvianPlate('a1b234')).toBe('A1B-234');
  });

  it('formats 7 chars always with hyphen after 3rd char (XXX-XXXX)', () => {
    expect(formatPeruvianPlate('abc1234')).toBe('ABC-1234');
    expect(formatPeruvianPlate('ab12345')).toBe('AB1-2345');
    expect(formatPeruvianPlate('a123456')).toBe('A12-3456');
  });

  it('validates complete Peruvian plates only', () => {
    expect(isValidPeruvianPlate('')).toBe(false);
    expect(isValidPeruvianPlate('AB-12')).toBe(false);
    expect(isValidPeruvianPlate('ABC-123')).toBe(true);
    expect(isValidPeruvianPlate('AB-1234')).toBe(true);
    expect(isValidPeruvianPlate('ABC-1234')).toBe(true);
    expect(isValidPeruvianPlate('AB1-2345')).toBe(true);
    expect(isValidPeruvianPlate('ABC-12345')).toBe(false);
    expect(isValidPeruvianPlate('1234-5A')).toBe(true);
    expect(isValidPeruvianPlate('AXB-C12')).toBe(false);
  });

  // L = letra, D = número. Cualquier otra combinación no es una placa de Perú.
  const OFFICIAL_SHAPES: Record<string, string> = {
    LLLDDD: 'LLL-DDD', LDLDDD: 'LDL-DDD', LLDDDD: 'LLD-DDD', LDDDDD: 'LDD-DDD',
    DDDDDL: 'DDDD-DL', DDDDLL: 'DDDD-LL',
    LLLDDDD: 'LLL-DDDD', LDLDDDD: 'LDL-DDDD', LLDDDDD: 'LLD-DDDD', LDDDDDD: 'LDD-DDDD'
  };
  const allShapes = Array.from({ length: 8 }, (_, i) => i + 1).flatMap(length =>
    Array.from({ length: 2 ** length }, (_, n) => n.toString(2).padStart(length, '0').replace(/0/g, 'L').replace(/1/g, 'D'))
  );
  const toPlate = (shape: string) => shape.replace(/L/g, 'K').replace(/D/g, '7');

  it('shows a hyphen only in real plates, for every letter/number combination up to 8 characters', () => {
    expect(allShapes.length).toBe(510);
    for (const shape of allShapes) {
      expect(displayPeruvianPlate(toPlate(shape)), shape).toBe(toPlate(OFFICIAL_SHAPES[shape] ?? shape));
    }
  });

  it('uses the vehicle type to tell AB-1234 (motorcycle before 2013) from AB1-234 (car), changing nothing else', () => {
    const motorcycle: Record<string, string> = { ...OFFICIAL_SHAPES, LLDDDD: 'LL-DDDD', LDDDDD: 'LD-DDDD' };
    for (const shape of allShapes) {
      for (const type of ['moto', 'Motocicleta']) {
        expect(displayPeruvianPlate(toPlate(shape), type), shape).toBe(toPlate(motorcycle[shape] ?? shape));
      }
      for (const type of ['auto', 'camion', '']) {
        expect(displayPeruvianPlate(toPlate(shape), type), shape).toBe(toPlate(OFFICIAL_SHAPES[shape] ?? shape));
      }
    }
  });

  it('types and erases every combination without losing characters or getting stuck', () => {
    for (const shape of allShapes.filter(s => s.length <= 7)) {
      const plate = toPlate(shape);
      let value = '';
      for (let i = 1; i <= plate.length; i++) {
        const typed = computePeruvianPlateEdit(value + plate[i - 1], value.length + 1, { previousFormatted: value, inputType: 'insertText' });
        expect([typed.clean, typed.nextCaret], shape).toEqual([plate.slice(0, i), typed.formatted.length]);
        value = typed.formatted;
      }
      for (let i = plate.length - 1; i >= 0; i--) {
        const erased = computePeruvianPlateEdit(value.slice(0, -1), value.length - 1, { previousFormatted: value, inputType: 'deleteContentBackward' });
        expect(erased.clean, shape).toBe(plate.slice(0, i));
        value = erased.formatted;
      }
    }
  });

  it('corrects a misplaced hyphen and leaves texts that are not plates untouched', () => {
    expect(displayPeruvianPlate('12-34ab')).toBe('1234-AB');
    expect(displayPeruvianPlate('C6-0667', 'auto')).toBe('C60-667');
    expect(displayPeruvianPlate('AB-1234')).toBe('AB-1234');
    expect(displayPeruvianPlate('AB1-234')).toBe('AB1-234');
    for (const text of ['desconocido', 'UNKNOWN', 'sin_coincidencia', 'N/A', 'ABC12', '8BC123', '123-ABC']) {
      expect(displayPeruvianPlate(text)).toBe(text);
    }
    expect(displayPeruvianPlate(null)).toBe('');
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
