/**
 * The sample host that Claude's and ChatGPT's app-directory reviewers sign in as
 * (made by src/lib/review-account.ts). Its id never changes, so checks need no lookup.
 */
export const REVIEW_USER_ID = "5ea15e4d-0000-4000-8000-000000000001";
export const REVIEW_EMAIL = "reviewer@review.invalid";
export const REVIEW_DAYS = 90;

export const isReviewUser = (userId: string) => userId === REVIEW_USER_ID;

/** Addresses under .invalid can never receive mail (RFC 2606). Only the sample guests have them. */
export const isUndeliverableEmail = (address: string) => /\.invalid>?$/i.test(address.trim());
