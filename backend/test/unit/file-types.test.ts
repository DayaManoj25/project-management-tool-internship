import { cleanFilename, contentDisposition, detectFileType } from '../../src/modules/attachments/file-types';

// UNIT tests: the upload allowlist, file-name cleaning, download header

describe('detectFileType', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);

  it('needs an allowed extension AND matching content', () => {
    expect(detectFileType('photo.PNG', png)).toEqual({ mime: 'image/png', extension: 'png' });
    expect(detectFileType('report.docx', zip)?.mime).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(detectFileType('photo.jpg', png)).toBeNull(); // a PNG named .jpg: content doesn't match
    expect(detectFileType('archive.exe', zip)).toBeNull(); // not on the list
    expect(detectFileType('photo', png)).toBeNull(); // no extension
  });

  it('accepts UTF-8 text, even with a character cut off at the end of the sample', () => {
    const text = Buffer.from('naïve café ✓');
    expect(detectFileType('notes.txt', text)).not.toBeNull();
    expect(detectFileType('notes.txt', text.subarray(0, text.length - 1))).not.toBeNull(); // "✓" is 3 bytes; 2 remain
    expect(detectFileType('notes.txt', Buffer.from([0x68, 0x00, 0x69]))).toBeNull(); // NUL byte = binary
    expect(detectFileType('notes.csv', Buffer.from([0xc3, 0x28]))).toBeNull(); // invalid UTF-8
  });
});

describe('cleanFilename', () => {
  it('keeps only the last part of any path and removes control characters', () => {
    expect(cleanFilename('C:\\fakepath\\report.pdf')).toBe('report.pdf');
    expect(cleanFilename('../../etc/passwd')).toBe('passwd');
    expect(cleanFilename('bad\u0000name\r\n.txt')).toBe('badname.txt');
    expect(cleanFilename('..')).toBe('file');
    expect(cleanFilename('   ')).toBe('file');
  });

  it('shortens very long names but keeps the extension', () => {
    const cleaned = cleanFilename(`${'a'.repeat(300)}.pdf`);
    expect(cleaned).toHaveLength(200);
    expect(cleaned.endsWith('.pdf')).toBe(true);
  });
});

describe('contentDisposition', () => {
  it('always downloads, with the real name in UTF-8 and a safe ASCII fallback', () => {
    expect(contentDisposition('Résumé "final".pdf')).toBe(
      `attachment; filename="R_sum_ _final_.pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%22final%22.pdf`,
    );
  });
});
