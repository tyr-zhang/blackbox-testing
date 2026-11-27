// The dispatcher puts parsed flags on ctx.flags and command tokens in args.tokens.
// This helper just gives every command the same shape without depending on argv.
export function commandArgs(ctx, args = {}) {
  return {
    flags: ctx.flags ?? args.flags ?? {},
    tokens: args.tokens ?? [],
    raw: args.raw ?? [],
  };
}
