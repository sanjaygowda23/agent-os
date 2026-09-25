/**
 * Turn the LaTeX models emit into readable text.
 *
 * Asked "what is 4871 * 236?", a model replies
 * `\(4871 \times 236 = 1{,}149{,}556\)` — correct, and unreadable unless
 * something renders it. It is routine, not occasional: models reach for maths
 * notation whenever the answer is numeric.
 *
 * The thorough fix is KaTeX via remark-math/rehype-katex, which renders
 * arbitrary LaTeX properly. It also adds roughly 75 KB of JavaScript plus a
 * stylesheet and webfonts to a console whose entire shared bundle is 87 KB.
 * Agents here do arithmetic, not typesetting, so this trades completeness for
 * weight: unwrap the delimiters and translate the handful of commands that
 * actually turn up in a chat reply.
 *
 * Where it stops: anything genuinely two-dimensional — integrals, matrices,
 * stacked fractions, subscripted tensors — degrades to a flat approximation
 * rather than rendering. If that ever matters, this is the seam to replace.
 */

/** `\command` → the character a reader expects. */
const COMMANDS: [RegExp, string][] = [
  [/\\times/g, '×'],
  [/\\div/g, '÷'],
  [/\\cdot/g, '·'],
  [/\\pm/g, '±'],
  [/\\mp/g, '∓'],
  [/\\approx/g, '≈'],
  [/\\neq?/g, '≠'],
  [/\\leq?/g, '≤'],
  [/\\geq?/g, '≥'],
  [/\\ll/g, '≪'],
  [/\\gg/g, '≫'],
  [/\\infty/g, '∞'],
  [/\\sqrt/g, '√'],
  [/\\sum/g, 'Σ'],
  [/\\pi/g, 'π'],
  [/\\alpha/g, 'α'],
  [/\\beta/g, 'β'],
  [/\\theta/g, 'θ'],
  [/\\lambda/g, 'λ'],
  [/\\mu/g, 'μ'],
  [/\\sigma/g, 'σ'],
  [/\\rightarrow|\\to/g, '→'],
  [/\\leftarrow/g, '←'],
  // Escaped punctuation: the backslash is LaTeX's, not the reader's.
  [/\\([%$&_#{}])/g, '$1'],
];

function translate(math: string): string {
  let out = math;

  // `\frac{a}{b}` reads fine as a/b on one line.
  out = out.replace(/\\d?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2');

  // `\text{...}`, `\mathrm{...}` and friends are just their contents.
  out = out.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]*)\}/g, '$1');

  for (const [pattern, replacement] of COMMANDS) {
    out = out.replace(pattern, replacement);
  }

  // `1{,}149{,}556` — LaTeX's way of spacing a thousands separator.
  out = out.replace(/\{([,.])\}/g, '$1');

  // `10^{6}` → `10^6`, `x_{i}` → `x_i`. Braces carry no meaning in plain text.
  out = out.replace(/([\^_])\{([^{}]*)\}/g, '$1$2');

  // Spacing commands have no plain-text equivalent.
  out = out.replace(/\\[,;:!]/g, ' ').replace(/\\quad|\\qquad/g, '  ');

  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

/**
 * Normalise a whole message.
 *
 * Fenced code is passed through untouched — a reply that *shows* LaTeX in a
 * code block means the source, and rewriting it would be wrong.
 *
 * Single `$…$` is deliberately not treated as maths. This product prints
 * costs like `$0.000114` constantly, and a sentence mentioning two of them
 * would be silently mangled into whatever sat between the dollar signs.
 */
export function normaliseMath(content: string): string {
  if (!content) return content;

  return content
    .split(/(```[\s\S]*?```)/g)
    .map((segment) => {
      if (segment.startsWith('```')) return segment;

      return (
        segment
          // Display maths on its own line.
          .replace(/\\\[([\s\S]*?)\\\]/g, (_, math) => `\n\n${translate(math)}\n\n`)
          .replace(/\$\$([\s\S]*?)\$\$/g, (_, math) => `\n\n${translate(math)}\n\n`)
          // Inline maths stays inline.
          .replace(/\\\(([\s\S]*?)\\\)/g, (_, math) => translate(math))
      );
    })
    .join('');
}
