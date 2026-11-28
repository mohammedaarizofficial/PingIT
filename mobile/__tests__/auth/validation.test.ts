import {
  characterLength,
  utf8ByteLength,
  validateConfirmPassword,
  validateDisplayName,
  validateEmail,
  validateLoginPassword,
  validateNewPassword,
} from '../../src/auth/validation';

describe('validateEmail', () => {
  it.each([
    ['', 'required'],
    ['   ', 'required'],
    ['plain', 'invalid'],
    ['a@b', 'invalid'],
    ['a b@c.de', 'invalid'],
    ['@c.de', 'invalid'],
    [`${'a'.repeat(250)}@b.co`, 'invalid'],
  ])('rejects %j as %s', (value, code) => {
    expect(validateEmail(value)).toBe(code);
  });

  it.each(['a@b.co', '  user.name+tag@example.com  '])('accepts %j', (value) => {
    expect(validateEmail(value)).toBeNull();
  });
});

describe('validateLoginPassword', () => {
  it('only requires a value and does not trim', () => {
    expect(validateLoginPassword('')).toBe('required');
    expect(validateLoginPassword(' ')).toBeNull();
    expect(validateLoginPassword('x')).toBeNull();
  });
});

describe('validateNewPassword', () => {
  it('requires 12 characters', () => {
    expect(validateNewPassword('')).toBe('required');
    expect(validateNewPassword('a'.repeat(11))).toBe('tooShort');
    expect(validateNewPassword('a'.repeat(12))).toBeNull();
  });

  it('counts code points, not UTF-16 units', () => {
    expect(validateNewPassword('\u{1F600}'.repeat(11))).toBe('tooShort');
    expect(validateNewPassword('\u{1F600}'.repeat(12))).toBeNull();
  });

  it('allows spaces and applies no composition rules', () => {
    expect(validateNewPassword('            ')).toBeNull();
  });

  it('limits the password to 1024 bytes of UTF-8', () => {
    expect(validateNewPassword('a'.repeat(1024))).toBeNull();
    expect(validateNewPassword('a'.repeat(1025))).toBe('tooLong');
    expect(validateNewPassword('é'.repeat(512))).toBeNull(); // 2 bytes each = 1024
    expect(validateNewPassword('é'.repeat(513))).toBe('tooLong');
  });
});

describe('validateConfirmPassword', () => {
  it('requires an exact match', () => {
    expect(validateConfirmPassword('abc', 'abc')).toBeNull();
    expect(validateConfirmPassword('abc', 'abd')).toBe('mismatch');
    expect(validateConfirmPassword('abc', 'abc ')).toBe('mismatch');
  });
});

describe('validateDisplayName', () => {
  it('requires 1 to 100 characters after trimming', () => {
    expect(validateDisplayName('')).toBe('required');
    expect(validateDisplayName('   ')).toBe('required');
    expect(validateDisplayName('A')).toBeNull();
    expect(validateDisplayName('a'.repeat(100))).toBeNull();
    expect(validateDisplayName('a'.repeat(101))).toBe('tooLong');
  });
});

describe('length helpers', () => {
  it('measures characters and UTF-8 bytes', () => {
    expect(characterLength('a\u{1F600}')).toBe(2);
    expect(utf8ByteLength('a')).toBe(1);
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength('€')).toBe(3);
    expect(utf8ByteLength('\u{1F600}')).toBe(4);
  });
});
