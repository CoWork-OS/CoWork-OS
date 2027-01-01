import gfm from "remark-gfm";

/**
 * GitHub's Markdown, except that one tilde is only a tilde. Otherwise "1~3 and 4~9" loses both
 * and crosses out the words between them. Two tildes still cross out.
 */
export function remarkGfm(this: ThisParameterType<typeof gfm>): void {
  gfm.call(this, { singleTilde: false });
}
