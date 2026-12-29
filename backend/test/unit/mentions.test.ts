import { extractMentions, handleOf } from '../../src/modules/notifications/mentions';

// UNIT test of @mention parsing (pure function)

describe('extractMentions', () => {
  it.each([
    ['@leo can you check?', ['leo']],
    ['Thanks @Priya.Nair and @leo, and @leo again', ['priya.nair', 'leo']], // lowercase, no duplicates
    ['Ping @leo.', ['leo']], // full stop at the end of a sentence
    ['mail me@example.com please', []], // an email address is not a mention
    ['no mentions here', []],
    ['(@sam) and @diego-r', ['sam', 'diego-r']],
  ])('%s', (text, expected) => {
    expect(extractMentions(text)).toEqual(expected);
  });
});

describe('handleOf', () => {
  it("is the email's first part, lowercase", () => {
    expect(handleOf('Leo@teamflow.example')).toBe('leo');
  });
});
