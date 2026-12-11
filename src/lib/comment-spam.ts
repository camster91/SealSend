// Public event comments are an open guestbook, so links are the main spam vector.
const LINK_PATTERN = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|app|ru|xyz|info|biz|link|click|top|shop)\b)/i;

/** True when the text looks like it carries a web link. */
export function containsLink(text: string): boolean {
  return LINK_PATTERN.test(text);
}
