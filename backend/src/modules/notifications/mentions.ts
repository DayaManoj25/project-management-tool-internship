// @MENTIONS in comments: "@leo can you check?" -> the user whose email starts
// with "leo@". The email's first part is unique per person and has no spaces,
// unlike display names ("Leo Martins"), so it makes a reliable handle.

// "@leo, @Priya.Nair and @leo" -> ["leo", "priya.nair"] (lowercase, no duplicates).
// The handle must not follow a letter/digit, so "me@example.com" is not a mention.
export function extractMentions(text: string): string[] {
  const handles = new Set<string>();
  for (const match of text.matchAll(/(?<![\w.])@([a-z0-9][a-z0-9._-]{0,63})/gi)) {
    handles.add(match[1]!.replace(/[._-]+$/, '').toLowerCase()); // "@leo." at a sentence end -> "leo"
  }
  return [...handles];
}

// "leo@teamflow.example" -> "leo"
export const handleOf = (email: string) => email.split('@')[0]!.toLowerCase();
