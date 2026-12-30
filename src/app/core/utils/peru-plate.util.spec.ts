import { describe, it, expect } from 'vitest';
import {
  cleanPeruvianPlate,
  computePeruvianPlateEdit,
  displayPeruvianPlate,
  formatPeruvianPlate,
  isValidPeruvianPlate,
  parsePeruvianPlateWildcard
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

  it('places the hyphen in plates with wildcards', () => {
    const shown: Record<string, string> = {
      '***173': '***-173', 'cn****': 'CN*-***', 'CN**73': 'CN*-*73', '**J1**': '**J-1**', '*BC12*': '*BC-12*',
      'A*C*2*': 'A*C-*2*', 'ABC-1*3': 'ABC-1*3', '***1734': '***-1734', '**J1': '**J-1',
      '****5A': '****-5A', '12**5A': '12**-5A', '12**': '12**-', '12*': '12*', '1*****': '1***-**',
      '*': '*', '***': '***', '*******': '*******'
    };
    for (const [typed, expected] of Object.entries(shown)) {
      expect(formatPeruvianPlate(typed), typed).toBe(expected);
    }
  });

  it('reads wildcards as one character each and flags patterns shorter than a plate', () => {
    expect(parsePeruvianPlateWildcard('CN*-*73')).toEqual({ pattern: 'CN**73', incomplete: false });
    expect(parsePeruvianPlateWildcard('***-1734')).toEqual({ pattern: '***1734', incomplete: false });
    expect(parsePeruvianPlateWildcard('**J-1')).toEqual({ pattern: '**J1', incomplete: true });
    expect(parsePeruvianPlateWildcard('ABC-123')).toBeNull();
    expect(parsePeruvianPlateWildcard('')).toBeNull();
  });

  it('types, edits and erases every letter/number/wildcard combination keeping the cursor on the same character', () => {
    const symbols = ['K', '7', '*'];
    let level = [''];
    for (let length = 1; length <= 7; length++) {
      level = level.flatMap(prefix => symbols.map(s => prefix + s));
      for (const plate of level) {
        const shown = formatPeruvianPlate(plate);
        expect(shown.replace('-', ''), plate).toBe(plate);

        const before = formatPeruvianPlate(plate.slice(0, -1));
        const typed = computePeruvianPlateEdit(before + plate.slice(-1), before.length + 1, { previousFormatted: before, inputType: 'insertText' });
        expect(typed, plate).toEqual({ clean: plate, formatted: shown, nextCaret: shown.length });

        // Borrar cada carácter con Backspace, desde cualquier posición
        for (let i = 0; i < shown.length; i++) {
          if (shown[i] === '-') continue;
          const erased = computePeruvianPlateEdit(shown.slice(0, i) + shown.slice(i + 1), i, { previousFormatted: shown, inputType: 'deleteContentBackward' });
          const index = shown.slice(0, i).replace('-', '').length;
          expect(erased.clean, `${shown} @${i}`).toBe(plate.slice(0, index) + plate.slice(index + 1));
          expect(erased.formatted.slice(0, erased.nextCaret).replace('-', '').length, `${shown} @${i}`).toBe(index);
        }
      }
    }
  });

  it('corrects a misplaced hyphen and leaves texts that are not plates untouched', () => {
    expect(displayPeruvianPlate('12-34ab')).toBe('1234-AB');
    expect(displayPeruvianPlate('C6-0667', 'auto')).toBe('C60-667');
    expect(displayPeruvianPlate('AB-1234')).toBe('AB-1234');
    expect(displayPeruvianPlate('AB1-234')).toBe('AB1-234');
    for (const text of ['desconocido', 'UNKNOWN', 'sin_coincidencia', 'N/A', 'ABC12', '8BC123', '123-ABC', 'AB*C123']) {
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
