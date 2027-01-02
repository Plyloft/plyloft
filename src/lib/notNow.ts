/** The person answered "Not now" to what a start needs first: nothing started,
 *  and there is nothing to say. */
export class NotNow extends Error {
  constructor() {
    super("Not now.");
  }
}
export const isNotNow = (e: unknown): boolean => e instanceof NotNow;
