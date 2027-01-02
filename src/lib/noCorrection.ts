/**
 * What every field a person types words into spreads as its first props.
 * macOS offers its correction of the last word in a bubble, and the next click
 * only closes it: a press on Send, or on the Board, was lost. The underline of
 * a misspelt word stays (no `spellCheck` here). `TextField` and `GrowingText`
 * have it already.
 */
export const noCorrection = { autoCorrect: "off", autoCapitalize: "off" } as const;
